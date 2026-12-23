import { Inject, Module } from '@nestjs/common';
import { RecordNames } from '../../src/modules/audit/index.ts';
import { HANA, YONAS } from './example-module.ts';

const numbers = new Map([
  [HANA.id, 'C190001'],
  [YONAS.id, 'Y190002'],
]);

/** Stands for the membership module: it tells the audit log the Member Number of each Person. */
@Module({})
export class ExampleMembersModule {
  constructor(@Inject(RecordNames) names: RecordNames) {
    names.register('people.person', {
      namesOf: (ids) =>
        Promise.resolve(new Map([...numbers].filter(([personId]) => ids.includes(personId)))),
      idOf: (memberNumber) =>
        Promise.resolve([...numbers].find(([, number]) => number === memberNumber)?.[0]),
    });
  }
}
