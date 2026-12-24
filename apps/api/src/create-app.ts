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
import type { Response } from 'express';
import { discoverModules } from './discover-modules.ts';
import { HealthController } from './health.controller.ts';
import { publishOpenApi } from './openapi.ts';
import { ApiError } from './platform/api-error.ts';
import { type Clock, SystemClock } from './platform/clock.ts';
import type { Config } from './platform/config.ts';
import { CurrentActor } from './platform/current-actor.ts';
import { CurrentRequest } from './platform/current-request.ts';
import { FieldGroupsInterceptor } from './platform/field-groups.interceptor.ts';
import { PlatformModule } from './platform/platform.module.ts';
import { SafeLogger } from './platform/safe-log.ts';

/**
 * How long a connection may be idle, in milliseconds. The proxy uses one again for up to 2 minutes, and
 * has to be the first to close it: a request that meets a closed connection is never answered.
 */
const IDLE_CONNECTION = 130_000;

/** The whole application as a Nest module. The setup command uses it without the HTTP server. */
export async function createRootModule(
  config: Config,
  clock: Clock = new SystemClock(),
  extraModules: Type[] = [],
): Promise<Type> {
  @Module({
    imports: [PlatformModule.with(config, clock), ...(await discoverModules()), ...extraModules],
    controllers: [HealthController],
  })
  class RootModule {}
  return RootModule;
}

/** Tests pass modules of their own to try what the platform offers to every module. */
export async function createApp(
  config: Config,
  clock?: Clock,
  extraModules?: Type[],
): Promise<NestExpressApplication> {
  const app = await NestFactory.create<NestExpressApplication>(
    await createRootModule(config, clock, extraModules),
    {
      logger: new SafeLogger({ logLevels: ['error', 'warn', 'fatal'] }),
      abortOnError: false,
      // Two branches can each add the same path without a conflict in the files.
      routeConflictPolicy: { duplicate: 'error', shadow: 'warn' },
    },
  );
  app.setGlobalPrefix('api');
  const actor = app.get(CurrentActor);
  app.use((_request: unknown, _response: unknown, next: () => void) => actor.runRequest(next));
  const current = app.get(CurrentRequest);
  app.use((_request: unknown, response: Response, next: () => void) => current.run(response, next));
  // Computers are shared, and most answers are about people.
  app.use((_request: unknown, response: Response, next: () => void) => {
    response.setHeader('Cache-Control', 'no-store');
    next();
  });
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
  // Answers pass through these from last to first.
  const reflector = app.get(Reflector);
  app.useGlobalInterceptors(
    new StandardSchemaSerializerInterceptor(reflector),
    new FieldGroupsInterceptor(reflector),
  );
  app.getHttpServer().keepAliveTimeout = IDLE_CONNECTION;
  app.enableShutdownHooks();
  publishOpenApi(app);
  return app;
}
