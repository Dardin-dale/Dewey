#!/usr/bin/env node
/**
 * CDK app entry point.
 *
 * Deploys one bot per invocation, selected by BOT (default: dewey):
 *   npx cdk deploy DeweyStack
 *   BOT=marian npx cdk deploy MarianStack
 */
import 'source-map-support/register';
import * as cdk from 'aws-cdk-lib';
import { BotStack } from '../lib/bot-stack';
import { loadBotEnv } from '../src/bots';

const profile = loadBotEnv();

const app = new cdk.App();

new BotStack(app, profile.stackName, {
  profile,
  env: {
    account: process.env.CDK_DEFAULT_ACCOUNT,
    region: process.env.AWS_REGION || 'us-west-2',
  },
  description: profile.description,
});
