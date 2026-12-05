#!/usr/bin/env node
/**
 * CLI for managing the book club bots.
 * Select the bot with BOT=dewey (default) or BOT=marian.
 */
const { program } = require('commander');
const figlet = require('figlet');
const chalk = require('chalk');

require('ts-node').register({ compilerOptions: { module: 'commonjs' } });
const { loadBotEnv, assertNoAiKeys } = require('../src/bots');

const profile = loadBotEnv();
assertNoAiKeys(profile);

console.log(chalk.cyan(figlet.textSync(profile.name, { font: 'Standard', horizontalLayout: 'default' })));
console.log(chalk.gray(`Book Club Discord Bot${profile.ai ? '' : ' (AI-free)'}\n`));

program
  .name('dewey')
  .description(`CLI for managing the ${profile.name} Discord bot (set BOT=marian for Marian)`)
  .version('0.1.0');

program
  .command('status')
  .description('Show current configuration and status')
  .action(() => {
    console.log(chalk.bold(`\n📊 ${profile.name} Status (BOT=${profile.id})\n`));

    const discordConfigured = !!(
      process.env.DISCORD_APP_ID &&
      process.env.DISCORD_BOT_PUBLIC_KEY &&
      process.env.DISCORD_BOT_SECRET_TOKEN
    );

    console.log(chalk.bold('Discord Configuration:'));
    console.log(`  ${discordConfigured ? chalk.green('✓') : chalk.red('✗')} Discord credentials`);
    console.log(`  App ID: ${process.env.DISCORD_APP_ID || chalk.gray('not set')}`);
    console.log(`  Server ID: ${process.env.DISCORD_SERVER_ID || chalk.gray('not set (optional)')}`);

    console.log(chalk.bold('\nBook Data:'));
    console.log(`  ${chalk.green('✓')} Open Library (no key needed)`);
    console.log(`  ${process.env.GOOGLE_BOOKS_API_KEY ? chalk.green('✓') : chalk.gray('○')} Google Books (optional)`);

    if (profile.ai) {
      const geminiConfigured = !!process.env.GEMINI_API_KEY;
      const claudeConfigured = !!process.env.ANTHROPIC_API_KEY;
      const defaultProvider = process.env.DEFAULT_LLM_PROVIDER || 'gemini';
      console.log(chalk.bold('\nLLM Providers:'));
      console.log(`  ${geminiConfigured ? chalk.green('✓') : chalk.gray('○')} Gemini ${defaultProvider === 'gemini' ? chalk.cyan('(default)') : ''}`);
      console.log(`  ${claudeConfigured ? chalk.green('✓') : chalk.gray('○')} Claude ${defaultProvider === 'claude' ? chalk.cyan('(default)') : ''}`);
      if (!geminiConfigured && !claudeConfigured) {
        console.log(chalk.yellow('\n⚠️  No LLM provider configured. Add GEMINI_API_KEY or ANTHROPIC_API_KEY to .env'));
      }
    } else {
      console.log(chalk.bold('\nLLM Providers:'));
      console.log(`  ${chalk.green('✓')} none (${profile.name} is AI-free)`);
    }

    console.log(chalk.bold('\nAWS Configuration:'));
    console.log(`  Stack: ${profile.stackName}`);
    console.log(`  Region: ${process.env.AWS_REGION || chalk.gray('not set')}`);
    console.log(`  Profile: ${process.env.AWS_PROFILE || chalk.gray('default')}`);

    if (!discordConfigured) {
      const file = profile.id === 'dewey' ? '.env' : `.env.${profile.id}`;
      console.log(chalk.yellow(`\n⚠️  Discord not configured. Copy ${file}.example to ${file} and add your credentials.`));
    }
    console.log();
  });

const discord = require('./commands/discord');

program
  .command('invite')
  .description('Print the OAuth2 invite URL for this bot (also how you widen permissions later)')
  .action(() => run(() => discord.inviteUrl(profile)));

program
  .command('check')
  .description('Verify the Discord credentials in this bot\'s env file belong together (read-only)')
  .action(() => run(() => discord.checkCredentials(profile)));

program
  .command('endpoint')
  .description('Show the deployed Interactions URL and whether Discord points at it')
  .action(() => run(() => discord.endpoint(profile)));

program
  .command('lookup <title>')
  .description('Look up a book the way the bots do, showing each reading and step tried')
  .option('-q, --quiet', 'show only the result, not the steps')
  .action(async (title, options) => {
    const { lookupBook } = require('../src/books');
    console.log(chalk.gray(`Looking up: ${title}\n`));
    // The lookup writes one JSON line per call for the deployed logs; here the trace says more.
    const log = console.log;
    console.log = () => {};
    const trace = options.quiet
      ? undefined
      : (line) => log(line.startsWith('[') ? chalk.cyan(line) : chalk.gray(line));
    const { info, correctedFrom, matchedBy, suggestions } = await lookupBook(title, { trace }).finally(() => {
      console.log = log;
    });
    console.log();
    if (!info) {
      console.log(chalk.yellow('Not found.'));
      for (const s of suggestions) {
        console.log(chalk.gray(`  Did you mean: ${s.title}${s.authors.length ? ` by ${s.authors.join(', ')}` : ''}`));
      }
      return;
    }
    console.log(chalk.green(`Found by step: ${matchedBy}`));
    if (correctedFrom) console.log(chalk.gray(`Searched for "${correctedFrom}", showing "${info.title}"`));
    console.log();
    const { description, ...rest } = info;
    console.log(rest);
    console.log(chalk.cyan('─'.repeat(80)));
    console.log(description || chalk.gray('(no description)'));
    console.log(chalk.cyan('─'.repeat(80)));
  });

program
  .command('test-synopsis <title>')
  .description('Run the /synopsis feature locally and print the message payload')
  .option('-p, --provider <name>', 'LLM provider to use (gemini or claude), Dewey only')
  .action(async (title, options) => testFeature('synopsisFor', title, options.provider));

program
  .command('test-discussion <title>')
  .description('Run the /discussion feature locally')
  .option('-p, --provider <name>', 'LLM provider to use (gemini or claude), Dewey only')
  .action(async (title, options) => testFeature('discussionFor', title, options.provider));

program
  .command('test-warnings <title>')
  .description('Run the /content-warnings feature locally')
  .option('-p, --provider <name>', 'LLM provider to use (gemini or claude), Dewey only')
  .action(async (title, options) => testFeature('contentWarningsFor', title, options.provider));

program
  .command('test-recommend <basedOn>')
  .description('Run the /recommend feature locally (Dewey only)')
  .option('-p, --provider <name>', 'LLM provider to use (gemini or claude)')
  .action(async (basedOn, options) => testFeature('recommendationsFor', basedOn, options.provider));

program
  .command('show-commands')
  .description('List the Discord commands this bot registers')
  .action(() => {
    const { commandsFor } = require('../src/discord/commands');
    for (const command of commandsFor(profile)) {
      console.log(`  ${command.type === 3 ? '[message] ' : '/'}${command.name}${command.description ? chalk.gray(`  ${command.description}`) : ''}`);
    }
    console.log();
  });

program
  .command('show-prompts')
  .description('Show current prompt templates (Dewey only)')
  .action(() => {
    if (!profile.ai) {
      console.log(chalk.yellow(`${profile.name} has no prompts; it does not use an LLM.\n`));
      return;
    }
    const { getPrompts } = require('../src/prompts');
    const prompts = getPrompts();
    console.log(chalk.bold('\n📝 Current Prompt Templates\n'));
    for (const [name, text] of Object.entries(prompts)) {
      console.log(chalk.cyan(`${name}:`));
      console.log(chalk.gray(text));
      console.log();
    }
    console.log(chalk.yellow('💡 To customize prompts, set PROMPT_* variables in .env\n'));
  });

async function run(fn) {
  try {
    await fn();
  } catch (error) {
    console.error(chalk.red(`\n❌ ${error.message}\n`));
    process.exit(1);
  }
}

async function testFeature(fn, input, provider) {
  console.log(chalk.bold(`\n${profile.emoji} ${fn} for: ${input}\n`));
  try {
    if (provider) {
      if (!profile.ai) throw new Error(`${profile.name} has no LLM provider to select`);
      require('../src/llm/provider').getProviderManager().setCurrentProvider(provider);
    }
    const features = require('../src/features');
    const message = await features[fn](input);
    console.log(chalk.cyan('─'.repeat(80)));
    if (message.content) console.log(message.content);
    for (const embed of message.embeds || []) {
      console.log(chalk.bold(embed.title || ''));
      if (embed.author) console.log(chalk.gray(embed.author.name));
      if (embed.url) console.log(chalk.gray(embed.url));
      if (embed.thumbnail) console.log(chalk.gray(`cover: ${embed.thumbnail.url}`));
      if (embed.description) console.log(`\n${embed.description}\n`);
      for (const field of embed.fields || []) console.log(`${chalk.bold(field.name)}: ${field.value}`);
      if (embed.footer) console.log(chalk.gray(`\n${embed.footer.text}`));
    }
    console.log(chalk.cyan('─'.repeat(80)));
    console.log();
  } catch (error) {
    console.error(chalk.red(`\n❌ Error: ${error.message}\n`));
    process.exit(1);
  }
}

program.parse();
