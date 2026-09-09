/**
 * Local development server for testing Discord interactions.
 * Run with BOT=dewey (default) or BOT=marian.
 */
import express from 'express';
import { APIGatewayProxyEvent } from 'aws-lambda';
import { loadBotEnv, assertNoAiKeys } from './bots';

const profile = loadBotEnv();
assertNoAiKeys(profile);

// Imported after env is loaded so the handler sees the right bot.
// eslint-disable-next-line @typescript-eslint/no-var-requires
const { handler } = require('./index') as typeof import('./index');

const app = express();
const PORT = process.env.PORT || 3000;

app.use(
  express.json({
    verify: (req, _res, buf) => {
      (req as any).rawBody = buf.toString();
    },
  })
);

app.get('/', (_req, res) => {
  res.json({ status: 'ok', service: `${profile.id}-bot`, ai: profile.ai });
});

app.post('/interactions', async (req, res) => {
  const event: APIGatewayProxyEvent = {
    body: (req as any).rawBody || JSON.stringify(req.body),
    headers: {
      'x-signature-ed25519': (req.headers['x-signature-ed25519'] as string) || '',
      'x-signature-timestamp': (req.headers['x-signature-timestamp'] as string) || '',
      'content-type': 'application/json',
    },
    multiValueHeaders: {},
    httpMethod: 'POST',
    isBase64Encoded: false,
    path: '/interactions',
    pathParameters: null,
    queryStringParameters: null,
    multiValueQueryStringParameters: null,
    stageVariables: null,
    requestContext: {} as any,
    resource: '',
  };

  try {
    const result = await handler(event);
    if (!result) {
      res.status(200).json({ message: 'Async processing started' });
      return;
    }
    res.status(result.statusCode);
    Object.entries(result.headers || {}).forEach(([key, value]) => res.setHeader(key, value as string));
    if (result.body) {
      res.json(typeof result.body === 'string' ? JSON.parse(result.body) : result.body);
    } else {
      res.end();
    }
  } catch (error) {
    console.error('Error handling interaction:', error);
    res.status(500).json({ error: 'Internal server error', message: error instanceof Error ? error.message : 'Unknown error' });
  }
});

app.listen(PORT, () => {
  console.log(`\n🚀 ${profile.name} local server running on http://localhost:${PORT}`);
  console.log(`\n📝 Set Discord Interactions Endpoint URL to:`);
  console.log(`   http://localhost:${PORT}/interactions`);
  console.log(`\n💡 For external access, use ngrok:`);
  console.log(`   ngrok http ${PORT}`);
  console.log(`   Then use: https://YOUR-NGROK-URL/interactions\n`);

  if (profile.ai) {
    const { getProviderManager } = require('./llm/provider') as typeof import('./llm/provider');
    const providerManager = getProviderManager();
    console.log(`🤖 LLM Provider: ${providerManager.getCurrentProvider().toUpperCase()}`);
    console.log(`   Available: ${providerManager.getAvailableProviders().join(', ')}\n`);
  } else {
    console.log(`📖 ${profile.name} runs without AI. Book data comes from Open Library.\n`);
  }
});
