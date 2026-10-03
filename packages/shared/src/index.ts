/**
 * @corridor/shared — the contract between apps/server, apps/mobile and apps/admin.
 *
 * Nothing in here may import from an app. Types, zod schemas, regulatory
 * constants and pure functions only: it is consumed by a Node server, a React
 * Native bundle and a browser bundle alike.
 */
export * from './constants';
export * from './dto';
export * from './enums';
export * from './errors';
export * from './money';
export type * from './admin';
