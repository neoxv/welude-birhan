import {
  Body,
  Controller,
  Get,
  HttpStatus,
  Inject,
  Param,
  Post,
  Put,
  Query,
  UploadedFile,
  UseFilters,
  UseInterceptors,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { ApiBody, ApiConsumes, ApiTags } from '@nestjs/swagger';
import {
  ImportBatches,
  ImportCommitRequest,
  ImportCommitted,
  ImportComparison,
  ImportOrigins,
  ImportRowDecision,
  ImportRows,
  ImportRowsQuery,
  MAX_IMPORT_BYTES,
  OpenedImportBatch,
} from '@wbssms/shared/import';
import { z } from 'zod';
import { Allow, CurrentUser, type User } from '../../platform/access.ts';
import { ApiError } from '../../platform/api-error.ts';
import {
  fileToSave,
  Refuses,
  Returns,
  ReturnsFile,
  ReturnsNothing,
  XLSX,
} from '../../platform/contract.ts';
import { LinkedPeople } from '../identity/index.ts';
import { Commits } from './commits.ts';
import { Imports } from './imports.ts';
import { RowDecisions } from './row-decisions.ts';
import { Templates } from './template.ts';
import { UploadFilter } from './upload.filter.ts';

const BatchPath = z.object({ id: z.uuid() });
type BatchPath = z.infer<typeof BatchPath>;
const PersonPath = z.object({ id: z.uuid() });
type PersonPath = z.infer<typeof PersonPath>;
const RowPath = BatchPath.extend({ number: z.coerce.number().int().positive().max(2_000_000) });
type RowPath = z.infer<typeof RowPath>;

/**
 * For the whole school only: possible duplicates come from the whole register, and a file has
 * people of all Sections. What is answered here has everything about them, so each view is logged.
 */
@ApiTags('Import')
@Allow('import.upload')
@Controller('import')
export class ImportController {
  constructor(
    @Inject(Imports) private readonly imports: Imports,
    @Inject(Templates) private readonly templates: Templates,
    @Inject(Commits) private readonly commits: Commits,
    @Inject(RowDecisions) private readonly decisions: RowDecisions,
    @Inject(LinkedPeople) private readonly linkedPeople: LinkedPeople,
  ) {}

  /** Makes the spreadsheet to fill in, with today's lists and Sections. */
  @Get('template')
  @ReturnsFile(XLSX)
  async template() {
    return fileToSave(await this.templates.make(), XLSX, 'import-template.xlsx');
  }

  /** Checks a filled-in template and keeps it with what was found. Nothing enters the register. */
  @Post('batches')
  @UseInterceptors(
    FileInterceptor('file', {
      limits: { fileSize: MAX_IMPORT_BYTES, files: 1, fields: 0 },
      defParamCharset: 'utf8',
    }),
  )
  @UseFilters(UploadFilter)
  @ApiConsumes('multipart/form-data')
  @ApiBody({
    schema: { type: 'object', properties: { file: { type: 'string', format: 'binary' } } },
  })
  @Returns(OpenedImportBatch, HttpStatus.CREATED)
  @Refuses(HttpStatus.BAD_REQUEST, 'The file as a whole cannot be used')
  @Refuses(HttpStatus.PAYLOAD_TOO_LARGE, 'The file is too large')
  check(
    @UploadedFile() file: { buffer: Buffer; originalname: string } | undefined,
    @CurrentUser() user: User,
  ) {
    if (!file) throw new ApiError(HttpStatus.BAD_REQUEST, 'import.no_file', 'There is no file');
    return this.imports.check(file.buffer, file.originalname, user);
  }

  /** The latest files that were checked. */
  @Get('batches')
  @Returns(ImportBatches)
  async list(@CurrentUser() user: User) {
    return {
      items: await this.imports.batches(),
      isLinked: (await this.linkedPeople.byAccount([user.id])).has(user.id),
    };
  }

  @Get('batches/:id')
  @Returns(OpenedImportBatch)
  @Refuses(HttpStatus.NOT_FOUND, 'There is no such import')
  show(@Param({ schema: BatchPath }) { id }: BatchPath) {
    return this.imports.batch(id);
  }

  /** The rows of a file, with every problem and possible duplicate. */
  @Get('batches/:id/rows')
  @Returns(ImportRows)
  @Refuses(HttpStatus.NOT_FOUND, 'There is no such import')
  rows(
    @Param({ schema: BatchPath }) { id }: BatchPath,
    @Query({ schema: ImportRowsQuery }) query: ImportRowsQuery,
  ) {
    return this.imports.rows(id, query);
  }

  /** A row beside those whom it resembles, to decide whether they are the same. */
  @Get('batches/:id/rows/:number/comparison')
  @Returns(ImportComparison)
  @Refuses(HttpStatus.NOT_FOUND, 'There is no such row')
  @Refuses(HttpStatus.CONFLICT, 'The row has errors')
  compare(@Param({ schema: RowPath }) path: RowPath) {
    return this.decisions.compare(path);
  }

  /** Leaves a row out, or says who is whom, in place of what was decided before. */
  @Allow('import.commit')
  @Put('batches/:id/rows/:number/decision')
  @ReturnsNothing()
  @Refuses(HttpStatus.BAD_REQUEST, 'The answers make no sense')
  @Refuses(HttpStatus.NOT_FOUND, 'There is no such row')
  @Refuses(HttpStatus.CONFLICT, 'The row has errors, or is committed')
  async decide(
    @Param({ schema: RowPath }) path: RowPath,
    @Body({ schema: ImportRowDecision }) decision: ImportRowDecision,
    @CurrentUser() user: User,
  ) {
    await this.decisions.decide(path, decision, user);
  }

  /**
   * Lets rows enter the register, all in one transaction. Rows that no longer fit do not enter, and
   * the answer says so. Rows that are in the register already stay as they are, so the same request
   * can be sent again.
   */
  @Allow('import.commit')
  @Post('batches/:id/commits')
  @Returns(ImportCommitted, HttpStatus.CREATED)
  @Refuses(HttpStatus.NOT_FOUND, 'There is no such import')
  @Refuses(HttpStatus.CONFLICT, 'All Member Numbers of a year are used up')
  commit(
    @Param({ schema: BatchPath }) { id }: BatchPath,
    @Body({ schema: ImportCommitRequest }) { rows }: ImportCommitRequest,
    @CurrentUser() user: User,
  ) {
    return this.commits.commit(id, rows, user);
  }

  /** The files and rows by which a person came into the register. Empty for anyone else. */
  @Allow('import.upload', 'audit_log.view')
  @Get('origins/:id')
  @Returns(ImportOrigins)
  origins(@Param({ schema: PersonPath }) { id }: PersonPath) {
    return this.decisions.originsOf(id);
  }

  /** The file as it was uploaded. */
  @Get('batches/:id/file')
  @ReturnsFile(XLSX)
  @Refuses(HttpStatus.NOT_FOUND, 'There is no such import')
  async file(@Param({ schema: BatchPath }) { id }: BatchPath) {
    return fileToSave(await this.imports.file(id), XLSX, 'imported-file.xlsx');
  }
}
