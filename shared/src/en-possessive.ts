// English possessives after a filled-in value (QA): "{name}'s computer" with a name that ends in s ("James", "Carlos",
// "Sales") read "James's computer". After a value that ends in a lower-case s it reads "James' computer"; an
// upper-case one keeps "'s" (an acronym: "AWS's"). Only a text's "{key}'s" right after a value the code fills in is
// changed, never the text's own words. English texts only: the other languages say it without "'s".

const POSSESSIVE = /\{(\w+)\}(['’])s(?![\p{L}\p{N}])/gu

/** The template with "{key}'s" turned into "{key}'" where the value ends in a lower-case s (pure). */
export function enPossessive(template: string, params: Record<string, unknown> | undefined): string {
  if (!params || !template.includes('s')) return template
  return template.replace(POSSESSIVE, (all, k: string, mark: string) => {
    const v = params[k]
    return v !== undefined && v !== null && /s$/.test(String(v)) ? `{${k}}${mark}` : all
  })
}

/** A name with the English possessive: "James'", "Bob's", "AWS's" (the same rule, for code that builds English
 * text itself). */
export const possessive = (name: string): string => `${name}${/s$/.test(name) ? "'" : "'s"}`
