/* eslint-disable no-console -- a CLI seed script: its output IS the interface. */
/**
 * Development seed. Never run against production.
 *
 * Gives a fresh database everything the money path needs to run end to end offline:
 *   - fee rules and payout limits for the two launch corridors
 *   - an opening float, posted as a real balanced journal (the engine refuses to
 *     authorize a card it cannot fund the disbursement for)
 *   - a fresh sanctions replica (a stale or empty one makes every transfer fail closed)
 *   - one sender per KYC tier, with a contact per stub scenario
 *   - one administrator per role
 *
 * Idempotent: running it twice leaves the same data, so it can be part of every reset.
 */
import 'dotenv/config';
import { PrismaClient } from '@prisma/client';
import { hash } from '@node-rs/argon2';
import { createCipheriv, randomBytes } from 'node:crypto';
import { v7 as uuidv7 } from 'uuid';

const prisma = new PrismaClient({ datasources: { db: { url: process.env['MIGRATION_DATABASE_URL'] ?? '' } } });

/** Dev-only TOTP secret, shared by every seeded admin so a developer can use one authenticator. */
const DEV_TOTP_SECRET = 'JBSWY3DPEHPK3PXP';
const DEV_ADMIN_PASSWORD = 'ChangeMe!2026dev';
const DEV_PIN = '1234';

/** Mirrors `encryptField` in src/common; duplicated because the seed must not import the app. */
function encrypt(plaintext: string, key: Buffer): string {
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', key, iv);
  const ct = Buffer.concat([cipher.update(plaintext, 'utf8'), cipher.final()]);
  return Buffer.concat([iv, cipher.getAuthTag(), ct]).toString('base64');
}

async function seedPricing(): Promise<void> {
  const exists = await prisma.feeRule.count();
  if (exists === 0) {
    await prisma.feeRule.create({
      data: {
        id: uuidv7(),
        version: 1,
        minEurCents: 0n,
        // 1.50% + 0.50 EUR, never below 1.00 EUR. Placeholder pricing: the specs name no
        // fee schedule (progress-tracker.md Open Question 4), so this is data, not law.
        percentBps: 150,
        fixedFeeEurCents: 50n,
        minFeeEurCents: 100n,
      },
    });
  }
  for (const country of ['CI', 'SN'] as const) {
    await prisma.payoutLimit.upsert({
      where: { country_operator: { country, operator: 'ORANGE_MONEY' } },
      create: {
        id: uuidv7(),
        country,
        operator: 'ORANGE_MONEY',
        minPayoutXofUnits: 1_000n,
        maxPayoutXofUnits: 1_500_000n,
        estimatedDeliverySeconds: 30,
      },
      update: {},
    });
  }
}

async function seedFloat(): Promise<void> {
  if ((await prisma.ledgerTransaction.count({ where: { kind: 'FLOAT_TOPUP' } })) > 0) return;

  const account = async (code: 'PREFUND_FLOAT' | 'FX_CLEARING' | 'BANK_EUR', currency: 'EUR' | 'XOF') =>
    prisma.ledgerAccount.findFirstOrThrow({ where: { code, currency, subjectKey: 'GLOBAL' } });

  const [float, clearingXof, clearingEur, bank] = await Promise.all([
    account('PREFUND_FLOAT', 'XOF'),
    account('FX_CLEARING', 'XOF'),
    account('FX_CLEARING', 'EUR'),
    account('BANK_EUR', 'EUR'),
  ]);

  // 100 000 000 XOF of float, funded by the EUR wire that would have bought it. The seed
  // is the one place allowed to write ledger rows directly (it runs as the migrator, not
  // as the application), and it still posts a BALANCED journal in each currency.
  const xof = 100_000_000n;
  const eur = (xof * 100_000n) / 655_957n;
  await prisma.ledgerTransaction.create({
    data: {
      id: uuidv7(),
      kind: 'FLOAT_TOPUP',
      description: 'Development opening float',
      metadata: { idempotencyKey: 'dev-seed-opening-float' },
      entries: {
        create: [
          { id: uuidv7(), accountId: clearingEur.id, direction: 'DEBIT', amount: eur, currency: 'EUR' },
          { id: uuidv7(), accountId: bank.id, direction: 'CREDIT', amount: eur, currency: 'EUR' },
          { id: uuidv7(), accountId: float.id, direction: 'DEBIT', amount: xof, currency: 'XOF' },
          { id: uuidv7(), accountId: clearingXof.id, direction: 'CREDIT', amount: xof, currency: 'XOF' },
        ],
      },
    },
  });
}

async function seedSanctions(): Promise<void> {
  // One synthetic listed person, so a test can trigger a real match. `fetchedAt` is now:
  // the screening service treats an old replica as unusable and fails closed.
  await prisma.sanctionsListEntry.upsert({
    where: { list_externalId: { list: 'INTERNAL_BLOCKLIST', externalId: 'DEV-0001' } },
    create: {
      id: uuidv7(),
      list: 'INTERNAL_BLOCKLIST',
      externalId: 'DEV-0001',
      fullName: 'Viktor Testsanction',
      normalizedName: 'VIKTOR TESTSANCTION',
      aliases: [],
      nationalities: ['XX'],
      dateOfBirth: '1970-01-01',
      listVersion: 'dev-1',
      program: 'DEVELOPMENT-ONLY',
    },
    update: { fetchedAt: new Date() },
  });
  await prisma.sanctionsListEntry.updateMany({ data: { fetchedAt: new Date() } });
}

async function seedUsers(): Promise<void> {
  const pinHash = await hash(DEV_PIN);
  const users = [
    { phone: '+33612345678', first: 'Awa', last: 'Diallo', tier: 'TIER_1' as const },
    { phone: '+33687654321', first: 'Ibrahim', last: 'Traore', tier: 'TIER_2' as const },
  ];

  for (const u of users) {
    const user = await prisma.user.upsert({
      where: { phoneE164: u.phone },
      create: {
        id: uuidv7(),
        phoneE164: u.phone,
        firstName: u.first,
        lastName: u.last,
        dateOfBirth: new Date('1990-05-14T00:00:00.000Z'),
        countryOfResidence: 'FR',
        kycTier: u.tier,
        kycStatus: 'APPROVED',
        pinHash,
      },
      update: {},
    });

    // One contact per stub scenario, so every outcome is reachable by hand:
    // 00 success, 01 rejected, 02 timeout, 03 3DS, 04 capture failure.
    const names = ['Succes', 'Rejet', 'Timeout', '3DS requis', 'Echec capture'];
    for (let i = 0; i < names.length; i += 1) {
      const msisdn = `+22507010203${String(i).padStart(2, '0')}`;
      await prisma.beneficiary.upsert({
        where: {
          ownerId_msisdnE164_operator: { ownerId: user.id, msisdnE164: msisdn, operator: 'ORANGE_MONEY' },
        },
        create: {
          id: uuidv7(),
          ownerId: user.id,
          fullName: `Contact ${names[i] ?? i}`,
          msisdnE164: msisdn,
          operator: 'ORANGE_MONEY',
          country: 'CI',
        },
        update: {},
      });
    }
  }
}

async function seedAdmins(): Promise<void> {
  const keyB64 = process.env['FIELD_ENCRYPTION_KEY_BASE64'] ?? '';
  const key = Buffer.from(keyB64, 'base64');
  if (key.length !== 32) {
    throw new Error('FIELD_ENCRYPTION_KEY_BASE64 is not set: run `npm run setup:keys` first');
  }
  const passwordHash = await hash(DEV_ADMIN_PASSWORD);
  const totpSecretEnc = encrypt(DEV_TOTP_SECRET, key);

  const admins = [
    { email: 'super@corridor.dev', name: 'Super Admin', roles: ['ADMIN_SUPER'] },
    { email: 'analyst@corridor.dev', name: 'Compliance Analyst', roles: ['COMPLIANCE_ANALYST'] },
    { email: 'officer@corridor.dev', name: 'Compliance Officer', roles: ['COMPLIANCE_OFFICER'] },
    { email: 'treasury@corridor.dev', name: 'Treasury Ops', roles: ['TREASURY_OPS'] },
    { email: 'treasury2@corridor.dev', name: 'Treasury Ops 2', roles: ['TREASURY_OPS'] },
    { email: 'support@corridor.dev', name: 'Support Agent', roles: ['SUPPORT_AGENT'] },
    { email: 'auditor@corridor.dev', name: 'Read-only Auditor', roles: ['READ_ONLY_AUDITOR'] },
  ] as const;

  for (const a of admins) {
    await prisma.adminUser.upsert({
      where: { email: a.email },
      create: {
        id: uuidv7(),
        email: a.email,
        fullName: a.name,
        roles: [...a.roles],
        passwordHash,
        totpSecretEnc,
      },
      update: {},
    });
  }
}

async function main(): Promise<void> {
  if (process.env['NODE_ENV'] === 'production') {
    throw new Error('refusing to seed development data in production');
  }
  await seedPricing();
  await seedFloat();
  await seedSanctions();
  await seedUsers();
  await seedAdmins();
  console.log('seeded: pricing, float, sanctions replica, 2 senders, 7 administrators');
  console.log(`admin password: ${DEV_ADMIN_PASSWORD}   TOTP secret (all admins): ${DEV_TOTP_SECRET}`);
}

main()
  .catch((error: unknown) => {
    console.error(error);
    process.exitCode = 1;
  })
  .finally(() => void prisma.$disconnect());
