import type { INestApplication } from '@nestjs/common';
import { DocumentBuilder, SwaggerModule } from '@nestjs/swagger';

/** Serves the description at /api/openapi.json and a readable version at /api/docs. */
export function publishOpenApi(app: INestApplication): void {
  const description = new DocumentBuilder()
    .setTitle('Welude Birhan Sunday School Management System')
    .setVersion('1.0')
    .addCookieAuth('__Host-session')
    .build();
  SwaggerModule.setup('api/docs', app, () => SwaggerModule.createDocument(app, description), {
    jsonDocumentUrl: 'api/openapi.json',
  });
}
