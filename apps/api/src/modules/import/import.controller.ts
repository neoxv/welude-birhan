import {
  Controller,
  Get,
  HttpStatus,
  Inject,
  Param,
  Post,
  Query,
  UploadedFile,
  UseFilters,
  UseInterceptors,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { ApiBody, ApiConsumes, ApiTags } from '@nestjs/swagger';
import {
  ImportBatch,
  ImportBatches,
  ImportRows,
  ImportRowsQuery,
  MAX_IMPORT_BYTES,
} from '@wbssms/shared/import';
import { z } from 'zod';
import { Allow, CurrentUser, type User } from '../../platform/access.ts';
import { ApiError } from '../../platform/api-error.ts';
import { fileToSave, Refuses, Returns, ReturnsFile, XLSX } from '../../platform/contract.ts';
import { Imports } from './imports.ts';
import { Templates } from './template.ts';
import { UploadFilter } from './upload.filter.ts';

const BatchPath = z.object({ id: z.uuid() });
type BatchPath = z.infer<typeof BatchPath>;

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
  @Returns(ImportBatch, HttpStatus.CREATED)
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
  async list() {
    return { items: await this.imports.batches() };
  }

  @Get('batches/:id')
  @Returns(ImportBatch)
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

  /** The file as it was uploaded. */
  @Get('batches/:id/file')
  @ReturnsFile(XLSX)
  @Refuses(HttpStatus.NOT_FOUND, 'There is no such import')
  async file(@Param({ schema: BatchPath }) { id }: BatchPath) {
    return fileToSave(await this.imports.file(id), XLSX, 'imported-file.xlsx');
  }
}
