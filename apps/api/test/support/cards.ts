import { Body, Controller, Inject, Module, Post } from '@nestjs/common';
import { z } from 'zod';
import CardsModule, { CardCodes } from '../../src/modules/cards/index.ts';
import { AnyUser } from '../../src/platform/access.ts';
import { Returns } from '../../src/platform/contract.ts';
import type { TestClient } from './client.ts';
import { readCards } from './read-cards.ts';

const Scan = z.object({ text: z.string() });
const Found = z.object({
  code: z.object({ personId: z.uuid(), isCancelled: z.boolean() }).nullable(),
});

/** Looks codes up the way that the scanner of the attendance module does. */
@AnyUser()
@Controller('example-scanner')
class ExampleScannerController {
  constructor(@Inject(CardCodes) private readonly codes: CardCodes) {}

  @Post()
  @Returns(Found)
  async scan(@Body({ schema: Scan }) { text }: z.infer<typeof Scan>) {
    const found = await this.codes.find(text);
    return {
      code: found ? { personId: found.personId, isCancelled: found.cancelledAt !== null } : null,
    };
  }
}

@Module({ imports: [CardsModule], controllers: [ExampleScannerController] })
export class ExampleScannerModule {}

/** Whose card this is and whether it still works, or null if nobody was ever given it. */
export const scan = async (browser: TestClient, text: string) =>
  (await browser.post('/api/example-scanner', { text })).body.code;

export const cardOf = async (browser: TestClient, personId: string) =>
  (await browser.get(`/api/people/${personId}/card`)).body;

export const cancel = (officer: TestClient, personId: string, codeId: string) =>
  officer.post(`/api/people/${personId}/card/cancel`, { codeId });

export const print = (officer: TestClient, personIds: string[]) =>
  officer.post('/api/cards/print', { personIds });

/** Prints cards that must be allowed, and reads the file. */
export async function printed(officer: TestClient, ...personIds: string[]) {
  const { status, body } = await print(officer, personIds);
  if (status !== 200) throw new Error(`Not printed: ${status} ${JSON.stringify(body)}`);
  return readCards(body);
}

/** What the QR codes hold on the cards printed for these people, in the same order. */
export async function codesOf(officer: TestClient, ...personIds: string[]): Promise<string[]> {
  return (await printed(officer, ...personIds)).flatMap(({ codes }) =>
    codes.map(({ text }) => text),
  );
}
