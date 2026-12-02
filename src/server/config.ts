import { resolve } from 'node:path';
import { BUILD_INFO } from '../shared/buildInfo.ts';
import { migrations } from './db/migrations.ts';
import { DEFAULT_ORGANIZATION_ID } from './domain/tenancy.ts';

export const API_VERSION = '1';
export const SCHEMA_VERSION = String(migrations.at(-1)!.version);
export const UI_VERSION = BUILD_INFO.version;

const intFromEnv = (name: string, fallback: number) => {
  const value = Number(process.env[name]);
  return Number.isInteger(value) && value > 0 ? value : fallback;
};

const urlsFromEnv = () => {
  const urls = process.env.ABDO_INTERNET_PROBE_URLS?.split(',')
    .map((url) => url.trim())
    .filter(Boolean);
  return urls?.length
    ? urls
    : ['http://www.msftconnecttest.com/connecttest.txt', 'https://www.google.com/generate_204'];
};

export type ServerConfig = {
  host: string;
  port: number;
  databasePath: string;
  sessionHours: number;
  secureCookie: boolean;
  internetRequired: boolean;
  internetProbeUrls: string[];
  internetProbeTimeoutMs: number;
  internetProbeCacheMs: number;
  backupDirectory?: string;
  personalVaultDirectory?: string;
  purchaseContinuous?: boolean;
  publicOrigin?: string;
  pushPublicKey?: string;
  pushPrivateKey?: string;
  pushSubject?: string;
  googleClientId?: string;
  googleClientSecret?: string;
  googleRedirectUri?: string;
  googleRegistrationOrganizationId?: string;
  setupToken?: string;
};

export function loadConfig(overrides: Partial<ServerConfig> = {}): ServerConfig {
  return {
    host: overrides.host ?? process.env.ABDO_HOST ?? '127.0.0.1',
    port: overrides.port ?? intFromEnv('ABDO_PORT', 4310),
    databasePath: overrides.databasePath ?? resolve(process.env.ABDO_DB_PATH ?? './var/abdo-erp.sqlite'),
    sessionHours: overrides.sessionHours ?? intFromEnv('ABDO_SESSION_HOURS', 12),
    secureCookie: overrides.secureCookie ?? process.env.ABDO_COOKIE_SECURE === 'true',
    internetRequired: overrides.internetRequired ?? process.env.ABDO_INTERNET_REQUIRED === 'true',
    internetProbeUrls: overrides.internetProbeUrls ?? urlsFromEnv(),
    internetProbeTimeoutMs:
      overrides.internetProbeTimeoutMs ?? intFromEnv('ABDO_INTERNET_PROBE_TIMEOUT_MS', 5_000),
    internetProbeCacheMs: overrides.internetProbeCacheMs ?? intFromEnv('ABDO_INTERNET_PROBE_CACHE_MS', 2_000),
    backupDirectory: overrides.backupDirectory ?? process.env.ABDO_BACKUP_DIRECTORY,
    personalVaultDirectory: overrides.personalVaultDirectory ?? process.env.ABDO_PERSONAL_VAULT_DIRECTORY,
    purchaseContinuous: overrides.purchaseContinuous ?? process.env.ABDO_PURCHASE_CONTINUOUS === 'true',
    publicOrigin: overrides.publicOrigin ?? process.env.ABDO_PUBLIC_ORIGIN,
    pushPublicKey: overrides.pushPublicKey ?? process.env.ABDO_PUSH_PUBLIC_KEY,
    pushPrivateKey: overrides.pushPrivateKey ?? process.env.ABDO_PUSH_PRIVATE_KEY,
    pushSubject: overrides.pushSubject ?? process.env.ABDO_PUSH_SUBJECT,
    googleClientId: overrides.googleClientId ?? process.env.ABDO_GOOGLE_CLIENT_ID ?? '',
    googleClientSecret: overrides.googleClientSecret ?? process.env.ABDO_GOOGLE_CLIENT_SECRET ?? '',
    googleRedirectUri:
      overrides.googleRedirectUri ??
      process.env.ABDO_GOOGLE_REDIRECT_URI ??
      'https://localhost/api/auth/google/callback',
    googleRegistrationOrganizationId:
      overrides.googleRegistrationOrganizationId ??
      process.env.ABDO_GOOGLE_REGISTRATION_ORGANIZATION_ID ??
      DEFAULT_ORGANIZATION_ID,
    setupToken: overrides.setupToken ?? process.env.ABDO_SETUP_TOKEN ?? '',
  };
}
