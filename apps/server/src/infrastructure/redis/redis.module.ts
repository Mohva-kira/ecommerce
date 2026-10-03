import { Global, Module } from '@nestjs/common';
import { RedisService } from './redis.service';
import { RedlockService } from './redlock.service';
import { StubStateStore } from './stub-state.store';

@Global()
@Module({
  providers: [RedisService, RedlockService, StubStateStore],
  exports: [RedisService, RedlockService, StubStateStore],
})
export class RedisModule {}
