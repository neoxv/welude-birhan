import {
  HttpStatus,
  Module,
  StandardSchemaSerializerInterceptor,
  StandardSchemaValidationPipe,
  type Type,
} from '@nestjs/common';
import { NestFactory, Reflector } from '@nestjs/core';
import type { NestExpressApplication } from '@nestjs/platform-express';
import cookieParser from 'cookie-parser';
import { discoverModules } from './discover-modules.ts';
import { HealthController } from './health.controller.ts';
import { publishOpenApi } from './openapi.ts';
import { ApiError } from './platform/api-error.ts';
import { type Clock, SystemClock } from './platform/clock.ts';
import type { Config } from './platform/config.ts';
import { PlatformModule } from './platform/platform.module.ts';

/** The whole application as a Nest module. The setup command uses it without the HTTP server. */
export async function createRootModule(
  config: Config,
  clock: Clock = new SystemClock(),
): Promise<Type> {
  @Module({
    imports: [PlatformModule.with(config, clock), ...(await discoverModules())],
    controllers: [HealthController],
  })
  class RootModule {}
  return RootModule;
}

export async function createApp(config: Config, clock?: Clock): Promise<NestExpressApplication> {
  const app = await NestFactory.create<NestExpressApplication>(
    await createRootModule(config, clock),
    {
      logger: ['error', 'warn'],
      abortOnError: false,
      // Two branches can each add the same path without a conflict in the files.
      routeConflictPolicy: { duplicate: 'error', shadow: 'warn' },
    },
  );
  app.setGlobalPrefix('api');
  app.use(cookieParser());
  app.useGlobalPipes(
    new StandardSchemaValidationPipe({
      exceptionFactory: (issues) =>
        new ApiError(
          HttpStatus.BAD_REQUEST,
          'app.invalid_request',
          'The request does not match the API description',
          issues.map(({ path = [], message }) => ({
            path: path.map((part) => String(typeof part === 'object' ? part.key : part)).join('.'),
            message,
          })),
        ),
    }),
  );
  app.useGlobalInterceptors(new StandardSchemaSerializerInterceptor(app.get(Reflector)));
  app.enableShutdownHooks();
  publishOpenApi(app);
  return app;
}
