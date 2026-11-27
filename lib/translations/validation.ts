import { z } from 'zod';

export const draftInput = z.object({
  sourceId: z.string().regex(/^[a-z0-9-]{1,100}$/),
  sourceHash: z.string().regex(/^[a-f0-9]{64}$/),
  expectedUid: z.string().min(1).max(128),
  expectedVersion: z.number().int().min(0).max(1_000_000),
  targets: z.array(z.object({ id: z.string().min(1).max(160), text: z.string().max(4000) }).strict()).max(100),
  glossary: z.array(z.object({ source: z.string().min(1).max(100), target: z.string().min(1).max(100) }).strict()).max(20),
}).strict().refine(value => value.targets.reduce((sum, item) => sum + item.text.length, 0) <= 50_000, 'Keep this pilot draft under 50,000 characters.');

export const aiInput = z.object({
  sourceId: z.string().regex(/^[a-z0-9-]{1,100}$/),
  expectedUid: z.string().min(1).max(128),
  expectedVersion: z.number().int().min(1),
  consent: z.literal(true),
}).strict();

export const translationEditionInput = z.object({
  sourceId: z.string().regex(/^[a-z0-9-]{1,100}$/),
  expectedUid: z.string().min(1).max(128),
  expectedVersion: z.number().int().min(1),
  title: z.string().trim().min(1).max(200),
  translatorName: z.string().trim().min(1).max(120),
  reviewedByFluentReader: z.literal(true),
}).strict();
