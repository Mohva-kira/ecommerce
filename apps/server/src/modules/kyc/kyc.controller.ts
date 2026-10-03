import { Body, Controller, Get, HttpCode, Post } from '@nestjs/common';
import {
  confirmUploadRequestSchema,
  requestTier2RequestSchema,
  requestUploadUrlRequestSchema,
  type ConfirmUploadRequest,
  type KycStatusResponse,
  type RequestTier2Request,
  type RequestUploadUrlRequest,
  type RequestUploadUrlResponse,
} from '@corridor/shared';
import { CurrentUser, zod, type AuthenticatedUser } from '../../common';
import { KycService } from './kyc.service';

@Controller('kyc')
export class KycController {
  constructor(private readonly kyc: KycService) {}

  @Get('status')
  status(@CurrentUser() user: AuthenticatedUser): Promise<KycStatusResponse> {
    return this.kyc.status(user.id);
  }

  @Post('documents/upload-url')
  @HttpCode(201)
  uploadUrl(
    @CurrentUser() user: AuthenticatedUser,
    @Body(zod(requestUploadUrlRequestSchema)) body: RequestUploadUrlRequest,
  ): Promise<RequestUploadUrlResponse> {
    return this.kyc.requestUploadUrl(user.id, body);
  }

  @Post('documents/confirm')
  @HttpCode(204)
  async confirm(
    @CurrentUser() user: AuthenticatedUser,
    @Body(zod(confirmUploadRequestSchema)) body: ConfirmUploadRequest,
  ): Promise<void> {
    await this.kyc.confirmUpload(user.id, body.documentId);
  }

  @Post('tier2')
  @HttpCode(200)
  requestTier2(
    @CurrentUser() user: AuthenticatedUser,
    @Body(zod(requestTier2RequestSchema)) body: RequestTier2Request,
  ): Promise<KycStatusResponse> {
    return this.kyc.requestTier2(user.id, body);
  }
}
