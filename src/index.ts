/**
 * AWS Lambda handler for Discord interactions (both bots).
 *
 * Flow: API Gateway -> verify signature -> handleInteraction (fast path).
 * Deferred commands re-invoke this function asynchronously so the slow work
 * (catalog lookups, LLM calls, thread posting) runs outside Discord's window.
 */
import { APIGatewayProxyEvent, APIGatewayProxyResult } from 'aws-lambda';
import { LambdaClient, InvokeCommand } from '@aws-sdk/client-lambda';
import { verifyKey } from 'discord-interactions';
import {
  APIInteraction,
  APIChatInputApplicationCommandInteraction,
  APIMessageApplicationCommandInteraction,
  ApplicationCommandType,
  InteractionResponseType,
} from 'discord-api-types/v10';
import { loadBotEnv, assertNoAiKeys } from './bots';
import { handleInteraction, getMessageCommandContent, getStringOption } from './discord/handler';
import {
  sendFollowUp,
  sendToThread,
  sendBatchToThread,
  sendBatchResults,
  BatchResult,
  sendPrivateResults,
  sendReply,
  createStandaloneThread,
  createThreadFromMessage,
  createPoll,
} from './discord/api';
import {
  synopsisFor,
  batchSynopses,
  discussionFor,
  contentWarningsFor,
  recommendationsFor,
  parseTitles,
  simpleParseTitles,
} from './features';
import { BotMessage } from './discord/messages';

const profile = loadBotEnv();
assertNoAiKeys(profile);

const lambdaClient = new LambdaClient({});

type CommandInteraction = APIChatInputApplicationCommandInteraction | APIMessageApplicationCommandInteraction;

interface DeferredProcessingEvent {
  type: 'deferred_processing';
  interaction: CommandInteraction;
}

const MAX_BATCH = 20;

export async function handler(
  event: APIGatewayProxyEvent | DeferredProcessingEvent
): Promise<APIGatewayProxyResult | void> {
  if ('type' in event && event.type === 'deferred_processing') {
    await processDeferred(event.interaction);
    return;
  }

  const apiEvent = event as APIGatewayProxyEvent;
  const signature = apiEvent.headers['x-signature-ed25519'];
  const timestamp = apiEvent.headers['x-signature-timestamp'];
  const rawBody = apiEvent.body || '';

  const publicKey = process.env.DISCORD_BOT_PUBLIC_KEY;
  if (!publicKey) {
    console.error('DISCORD_BOT_PUBLIC_KEY not set');
    return { statusCode: 500, body: JSON.stringify({ error: 'Server configuration error' }) };
  }
  if (!signature || !timestamp) {
    return { statusCode: 401, body: JSON.stringify({ error: 'Missing signature or timestamp' }) };
  }
  if (!(await verifyKey(rawBody, signature, timestamp, publicKey))) {
    return { statusCode: 401, body: JSON.stringify({ error: 'Invalid request signature' }) };
  }

  const interaction: APIInteraction = JSON.parse(rawBody);

  try {
    const response = await handleInteraction(interaction);

    if (response.type === InteractionResponseType.DeferredChannelMessageWithSource) {
      const functionName = process.env.AWS_LAMBDA_FUNCTION_NAME;
      if (functionName) {
        const payload: DeferredProcessingEvent = {
          type: 'deferred_processing',
          interaction: interaction as CommandInteraction,
        };
        await lambdaClient.send(
          new InvokeCommand({
            FunctionName: functionName,
            InvocationType: 'Event',
            Payload: JSON.stringify(payload),
          })
        );
      } else {
        console.error('AWS_LAMBDA_FUNCTION_NAME not set, cannot process deferred');
      }
    }

    return {
      statusCode: 200,
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(response),
    };
  } catch (error) {
    console.error('Error handling interaction:', error);
    return { statusCode: 500, body: JSON.stringify({ error: 'Internal server error' }) };
  }
}

async function processDeferred(interaction: CommandInteraction): Promise<void> {
  const { name } = interaction.data;
  console.log(`processDeferred: bot=${profile.id} command="${name}" type=${interaction.data.type}`);

  try {
    if (interaction.data.type === ApplicationCommandType.Message) {
      await processMessageCommand(interaction as APIMessageApplicationCommandInteraction);
      return;
    }

    const slash = interaction as APIChatInputApplicationCommandInteraction;
    let message: BotMessage;

    switch (name) {
      case 'synopsis-batch':
        await processSynopsisBatch(slash);
        return;
      case 'poll':
        await processPollCommand(slash);
        return;
      case 'synopsis':
        message = await synopsisFor(getStringOption(slash, 'title'));
        break;
      case 'discussion':
        message = await discussionFor(getStringOption(slash, 'title'));
        break;
      case 'content-warnings':
        message = await contentWarningsFor(getStringOption(slash, 'title'));
        break;
      case 'recommend':
        message = await recommendationsFor(getStringOption(slash, 'based_on'));
        break;
      default:
        message = { content: `Unknown command: ${name}` };
    }

    await sendReply(slash, message);
  } catch (error) {
    console.error('Error processing deferred interaction:', error);
    await sendFollowUp(interaction, `❌ Error: ${error instanceof Error ? error.message : 'Unknown error'}`);
  }
}

/** Right-click "Generate Synopses": thread off the target message. */
async function processMessageCommand(interaction: APIMessageApplicationCommandInteraction): Promise<void> {
  if (interaction.data.name !== 'Generate Synopses') {
    await sendFollowUp(interaction, '❌ Unknown message command');
    return;
  }

  const content = getMessageCommandContent(interaction);
  if (!content) {
    await sendFollowUp(interaction, '❌ Could not read the message content');
    return;
  }

  const titles = await parseTitles(content);
  if (!(await checkBatchSize(interaction, titles))) return;

  const channelId = interaction.channel?.id || interaction.channel_id;
  const threadId = await createThreadFromMessage(
    channelId!,
    interaction.data.target_id,
    `${profile.emoji} Book Synopses (${titles.length} books)`
  );

  if (!threadId) {
    await sendFollowUp(interaction, processingNotice(titles));
    await sendBatchResults(interaction, await batchSynopses(titles));
    return;
  }

  await sendToThread(threadId, listNotice(titles));
  const notFound = await sendBatchToThread(threadId, await batchSynopses(titles));
  await sendFollowUp(interaction, postedNotice(titles, notFound), true);
  await sendPrivateResults(interaction, notFound);
}

async function processSynopsisBatch(interaction: APIChatInputApplicationCommandInteraction): Promise<void> {
  const titlesString = getStringOption(interaction, 'titles');
  const threadOption = interaction.data.options?.find((opt) => opt.name === 'thread');
  const useThread = threadOption && threadOption.type === 5 ? threadOption.value : false;

  const titles = await parseTitles(titlesString);
  if (!(await checkBatchSize(interaction, titles))) return;

  if (useThread) {
    const channelId = interaction.channel?.id || interaction.channel_id;
    const threadId = await createStandaloneThread(channelId!, `${profile.emoji} Book Synopses (${titles.length} books)`);
    if (threadId) {
      await sendToThread(threadId, listNotice(titles));
      const notFound = await sendBatchToThread(threadId, await batchSynopses(titles));
      await sendFollowUp(interaction, postedNotice(titles, notFound), true);
      await sendPrivateResults(interaction, notFound);
      return;
    }
    console.log('Thread creation failed, falling back to channel');
  }

  await sendFollowUp(interaction, processingNotice(titles));
  await sendBatchResults(interaction, await batchSynopses(titles));
}

async function checkBatchSize(interaction: CommandInteraction, titles: string[]): Promise<boolean> {
  if (titles.length === 0) {
    await sendFollowUp(interaction, '❌ Could not find any book titles in that input');
    return false;
  }
  if (titles.length > MAX_BATCH) {
    await sendFollowUp(interaction, `❌ Too many books (${titles.length}). Maximum ${MAX_BATCH} per batch.`);
    return false;
  }
  return true;
}

function postedNotice(titles: string[], notFound: BatchResult[]): string {
  const posted = titles.length - notFound.length;
  return notFound.length
    ? `✅ Synopses posted for ${posted} of ${titles.length} book(s) in thread. The rest I couldn't find; see below.`
    : `✅ Synopses posted for ${titles.length} book(s) in thread.`;
}

function listNotice(titles: string[]): string {
  return `Looking up:\n${titles.map((t, i) => `${i + 1}. ${t}`).join('\n')}`;
}

function processingNotice(titles: string[]): string {
  return `${profile.emoji} Processing ${titles.length} book(s): ${titles.join(', ')}\n\n_Synopses will appear below as they complete..._`;
}

/** /poll: native Discord poll plus a synopses thread hanging off it. */
async function processPollCommand(interaction: APIChatInputApplicationCommandInteraction): Promise<void> {
  const instructions = getStringOption(interaction, 'instructions');
  const durationOption = interaction.data.options?.find((opt) => opt.name === 'duration');
  const multipleOption = interaction.data.options?.find((opt) => opt.name === 'multiple');
  const duration = durationOption && durationOption.type === 4 ? durationOption.value : 24;
  const allowMultiple = multipleOption && multipleOption.type === 5 ? multipleOption.value : false;

  const titles = simpleParseTitles(getStringOption(interaction, 'books'));
  if (titles.length < 2 || titles.length > 10) {
    await sendFollowUp(interaction, '❌ Please provide 2-10 book titles');
    return;
  }

  const channelId = interaction.channel?.id || interaction.channel_id;
  if (!channelId) {
    await sendFollowUp(interaction, '❌ Could not determine channel');
    return;
  }

  const question = instructions
    ? `${profile.emoji} Which book should we read next? ${instructions}`
    : `${profile.emoji} Which book should we read next?`;

  const pollMessageId = await createPoll(channelId, {
    question,
    answers: titles,
    durationHours: duration,
    allowMultiselect: allowMultiple,
  });
  if (!pollMessageId) {
    await sendFollowUp(interaction, '❌ Failed to create poll. Check bot permissions.');
    return;
  }

  const threadId = await createThreadFromMessage(channelId, pollMessageId, `📖 Book Synopses (${titles.length} options)`);
  if (!threadId) {
    await sendFollowUp(interaction, '✅ Poll created! (Could not create synopses thread)', true);
    return;
  }

  await sendFollowUp(interaction, `✅ Poll created with ${titles.length} books! Posting synopses in thread...`, true);
  await sendToThread(threadId, listNotice(titles));
  await sendPrivateResults(interaction, await sendBatchToThread(threadId, await batchSynopses(titles)));
}
