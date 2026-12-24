import { Module } from '@nestjs/common';
import MembershipModule from '../membership/index.ts';
import PeopleModule from '../people/index.ts';
import SettingsModule from '../settings/index.ts';
import { FileReader } from './file-reader.ts';
import { ImportController } from './import.controller.ts';
import { Imports } from './imports.ts';
import { RowChecks } from './row-checks.ts';
import { Templates } from './template.ts';

@Module({
  imports: [MembershipModule, PeopleModule, SettingsModule],
  controllers: [ImportController],
  providers: [FileReader, Imports, RowChecks, Templates],
})
export class ImportModule {}
