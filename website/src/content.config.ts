import { defineCollection } from 'astro:content';
import { glob } from 'astro/loaders';
import { z } from 'astro/zod';

const home = defineCollection({
  loader: glob({ pattern: '**/*.mdx', base: './src/content/home' }),
  schema: z.object({
    title: z.string(),
    description: z.string(),
    headline: z.string().optional(),
    subheadline: z.string().optional(),
    ctaText: z.string(),
    ctaHref: z.string(),
    secondaryCtaText: z.string().optional(),
    secondaryCtaHref: z.string().optional(),
  }),
});

const features = defineCollection({
  loader: glob({ pattern: '**/*.mdx', base: './src/content/features' }),
  schema: z.object({
    title: z.string(),
    category: z.string(),
    guide: z.string(),
    order: z.number(),
  }),
});

const usage = defineCollection({
  loader: glob({ pattern: '**/*.mdx', base: './src/content/usage' }),
  schema: z.object({
    title: z.string(),
    step: z.number(),
  }),
});

const guides = defineCollection({
  loader: glob({ pattern: '**/*.mdx', base: './src/content/guides' }),
  schema: z.object({
    title: z.string(),
    description: z.string(),
    alt: z.string().optional(),
  }),
});

const faq = defineCollection({
  loader: glob({ pattern: '**/*.mdx', base: './src/content/faq' }),
  schema: z.object({
    question: z.string(),
    order: z.number().default(0),
  }),
});

export const collections = { home, features, usage, guides, faq };
