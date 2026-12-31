export function prefersReducedMotion(): boolean {
  return document.documentElement.hasAttribute('data-reduced-motion') ||
    !!window.matchMedia?.('(prefers-reduced-motion: reduce)').matches
}
