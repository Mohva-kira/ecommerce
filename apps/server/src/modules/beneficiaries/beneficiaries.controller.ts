import { Body, Controller, Delete, Get, HttpCode, Param, Post } from '@nestjs/common';
import {
  createBeneficiaryRequestSchema,
  type Beneficiary,
  type CreateBeneficiaryRequest,
} from '@corridor/shared';
import { CurrentUser, zod, type AuthenticatedUser } from '../../common';
import { BeneficiariesService } from './beneficiaries.service';

@Controller('beneficiaries')
export class BeneficiariesController {
  constructor(private readonly beneficiaries: BeneficiariesService) {}

  @Get()
  list(@CurrentUser() user: AuthenticatedUser): Promise<Beneficiary[]> {
    return this.beneficiaries.list(user.id);
  }

  @Post()
  @HttpCode(201)
  create(
    @CurrentUser() user: AuthenticatedUser,
    @Body(zod(createBeneficiaryRequestSchema)) body: CreateBeneficiaryRequest,
  ): Promise<Beneficiary> {
    return this.beneficiaries.create(user.id, body);
  }

  @Delete(':id')
  @HttpCode(204)
  async remove(@CurrentUser() user: AuthenticatedUser, @Param('id') id: string): Promise<void> {
    await this.beneficiaries.remove(user.id, id);
  }
}
