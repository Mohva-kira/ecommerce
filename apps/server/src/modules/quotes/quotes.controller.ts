import { Body, Controller, Get, HttpCode, Post } from '@nestjs/common';
import {
  createQuoteRequestSchema,
  fromMinorUnits,
  type CorridorLimits,
  type CreateQuoteRequest,
  type Quote,
} from '@corridor/shared';
import { CurrentUser, zod, type AuthenticatedUser } from '../../common';
import { QuotesService } from './quotes.service';

@Controller('quotes')
export class QuotesController {
  constructor(private readonly quotes: QuotesService) {}

  /**
   * Prices a transfer. Not idempotent-keyed: a quote moves no money, and a repeated call
   * simply produces a fresh, equally valid quote.
   */
  @Post()
  @HttpCode(201)
  async create(
    @CurrentUser() user: AuthenticatedUser,
    @Body(zod(createQuoteRequestSchema)) body: CreateQuoteRequest,
  ): Promise<Quote> {
    const quote = await this.quotes.create(
      user.id,
      fromMinorUnits(body.amountEurCents),
      body.country,
      body.operator,
    );
    return this.quotes.toDto(quote);
  }

  @Get('corridors')
  corridors(): Promise<readonly CorridorLimits[]> {
    return this.quotes.corridorLimits();
  }
}
