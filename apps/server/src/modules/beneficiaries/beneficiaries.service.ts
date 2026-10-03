import { Injectable } from '@nestjs/common';
import type { Beneficiary } from '@prisma/client';
import {
  isValidMsisdnForCountry,
  type Beneficiary as BeneficiaryDto,
  type CreateBeneficiaryRequest,
} from '@corridor/shared';
import { InvalidMsisdnError, NotFoundError, newId } from '../../common';
import { PrismaService } from '../../infrastructure';

@Injectable()
export class BeneficiariesService {
  constructor(private readonly prisma: PrismaService) {}

  /**
   * Recent contacts first, which is what the conversational screen's carousel shows.
   * Never-used contacts sort last by id (UUIDv7, so newest first among them).
   */
  async list(ownerId: string): Promise<BeneficiaryDto[]> {
    const rows = await this.prisma.client.beneficiary.findMany({
      where: { ownerId },
      orderBy: [{ lastUsedAt: { sort: 'desc', nulls: 'last' } }, { id: 'desc' }],
      take: 100,
    });
    return rows.map((row) => this.toDto(row));
  }

  async create(ownerId: string, body: CreateBeneficiaryRequest): Promise<BeneficiaryDto> {
    // The same corridor-aware check the transfer path uses. The legacy app hardcoded a
    // Mali (+223) pattern while the launch corridors are Côte d'Ivoire and Senegal.
    if (!isValidMsisdnForCountry(body.msisdnE164, body.country)) {
      throw new InvalidMsisdnError(body.msisdnE164, body.country);
    }

    // Upsert on the natural key, so adding the same number twice does not duplicate it.
    const row = await this.prisma.client.beneficiary.upsert({
      where: {
        ownerId_msisdnE164_operator: {
          ownerId,
          msisdnE164: body.msisdnE164,
          operator: body.operator,
        },
      },
      create: {
        id: newId(),
        ownerId,
        fullName: body.fullName,
        msisdnE164: body.msisdnE164,
        operator: body.operator,
        country: body.country,
        nickname: body.nickname ?? null,
      },
      update: { fullName: body.fullName, nickname: body.nickname ?? null },
    });
    return this.toDto(row);
  }

  async remove(ownerId: string, id: string): Promise<void> {
    // Scoped by owner in the WHERE, so deleting another user's contact is
    // indistinguishable from deleting one that does not exist.
    const { count } = await this.prisma.client.beneficiary.deleteMany({
      where: { id, ownerId },
    });
    if (count === 0) throw new NotFoundError('beneficiary', id);
  }

  toDto(b: Beneficiary): BeneficiaryDto {
    return {
      id: b.id,
      fullName: b.fullName,
      msisdnE164: b.msisdnE164,
      operator: b.operator,
      country: b.country,
      nickname: b.nickname,
      lastUsedAt: b.lastUsedAt?.toISOString() ?? null,
      useCount: b.useCount,
      isBlocked: b.isBlocked,
      createdAt: b.createdAt.toISOString(),
    };
  }
}
