/**
 * What a visitor opens, each with its own server reads or its own code to download. The Redis
 * check and the load time check open them all, and `local/pages-in-checks` keeps every page here.
 */
export const PAGES = [
  "/",
  "/?category=coding",
  "/?z=context",
  "/examples",
  "/usage",
  "/usage?measure=mentions",
  "/usage?category=image",
]
