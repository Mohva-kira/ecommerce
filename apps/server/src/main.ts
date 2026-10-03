import 'reflect-metadata';
// Loads apps/server/.env into the environment BEFORE the config module validates it. The
// application never reads process.env itself; this only populates it from the file.
import 'dotenv/config';
import { NestFactory } from '@nestjs/core';
import cookieParser from 'cookie-parser';
import { AppModule } from './app.module';
import { buildAppConfig } from './config';
import { AppLogger } from './infrastructure';

async function bootstrap(): Promise<void> {
  const config = buildAppConfig();

  const app = await NestFactory.create(AppModule, {
    // Keeps the exact bytes of the request body on `req.rawBody`. Webhook signatures are
    // computed over the raw bytes, and a body that has been parsed and re-serialised no
    // longer matches, so without this every genuine provider webhook would be rejected.
    rawBody: true,
    bufferLogs: true,
  });

  app.useLogger(new AppLogger(config.logLevel, !config.isProduction));
  // The admin refresh token travels as an httpOnly cookie.
  app.use(cookieParser());
  app.enableCors({
    origin: [...config.http.corsOrigins],
    credentials: true,
    exposedHeaders: ['x-request-id', 'idempotent-replay', 'retry-after'],
  });
  app.enableShutdownHooks();

  await app.listen(config.http.port);
}

void bootstrap();
