import { Module } from '@nestjs/common';
import IdentityModule from '../identity/index.ts';
import MembershipModule from '../membership/index.ts';
import PeopleModule from '../people/index.ts';
import SettingsModule from '../settings/index.ts';
import { CommitRules } from './commit-rules.ts';
import { Commits } from './commits.ts';
import { FileReader } from './file-reader.ts';
import { ImportMerge } from './import-merge.ts';
import { ImportController } from './import.controller.ts';
import { Imports } from './imports.ts';
import { RowChecks } from './row-checks.ts';
import { RowDecisions } from './row-decisions.ts';
import { Templates } from './template.ts';

@Module({
  imports: [IdentityModule, MembershipModule, PeopleModule, SettingsModule],
  controllers: [ImportController],
  providers: [
    CommitRules,
    Commits,
    FileReader,
    ImportMerge,
    Imports,
    RowChecks,
    RowDecisions,
    Templates,
  ],
  exports: [ImportMerge],
})
export class ImportModule {}
