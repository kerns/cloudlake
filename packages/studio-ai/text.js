// What a field is, what goes to the server about it, and what comes back into
// the document. No interface here, so it can be tested without a Studio.

const MOST = 40_000

/** The name of the built-in type a type is made of: "string" for a "heading" made of one. */
export function core(type) {
  while (type?.type) type = type.type
  return type?.name
}

const isBlock = (type) => {
  for (let at = type; at; at = at.type) if (at.name === 'block') return true
  return false
}
export const blockOf = (type) => (type?.jsonType === 'array' ? type.of?.find(isBlock) : undefined)

/** `options: {ai: false}` on a field. A schema that already says it in Sanity's own way means the same. */
const excluded = (type) => type?.options?.ai === false || Boolean(type?.options?.aiAssist?.exclude)

/** "line", "text" or "blocks"; nothing for a field that is not text for people. */
export function kindOf(type) {
  if (excluded(type) || type?.options?.list) return undefined
  if (type?.jsonType === 'string') return {string: 'line', text: 'text'}[core(type)]
  return blockOf(type) ? 'blocks' : undefined
}

const isTextBlock = (block) => Array.isArray(block?.children)
const spans = (block) => block.children.filter((child) => child?._type === 'span' && typeof child.text === 'string' && child.text)
const plain = (block) => block.children.map((child) => child?.text ?? '').join('')

/** Where the text of a rich text field is: a list of spans for each paragraph. */
export const pieces = (blocks) => (blocks ?? []).filter(isTextBlock)
  .map((block) => spans(block).map((span) => ({block: block._key, span: span._key, text: span.text}))).filter((all) => all.length)

/** The fields of an object that may be read out: not those that are hidden or can be, alone or with their fieldset. */
function fieldsOf(type) {
  const away = new Set((type?.fieldsets ?? []).filter((set) => !set.single && set.hidden).flatMap((set) => set.fields ?? []).map(({name}) => name))
  return (type?.fields ?? []).filter((field) => !away.has(field.name) && !field.type?.hidden && !excluded(field.type))
}
const memberOf = (type, item) => type?.of?.find((one) => one.name === item?._type) ?? (type?.of?.length === 1 ? type.of[0] : undefined)

/** Whether something around this field is kept out of AI, so that the field is too. */
export function closed(value, type, path) {
  for (const step of path) {
    if (excluded(type)) return true
    if (typeof step === 'string') [value, type] = [value?.[step], type?.fields?.find(({name}) => name === step)?.type]
    else {
      const item = Array.isArray(value) ? (typeof step === 'number' ? value[step] : value.find((one) => one?._key === step?._key)) : undefined
      ;[value, type] = [item, memberOf(type, item)]
    }
  }
  return excluded(type)
}

/** The document as text for the model, with the titles editors see. */
export function outline(value, type) {
  const lines = []
  const walk = (value, type, title) => {
    if (value === undefined || value === null || type?.hidden || excluded(type)) return
    if (typeof value === 'string') {
      if (value.trim()) lines.push(`${title}: ${value.trim()}`)
    } else if (Array.isArray(value)) {
      if (value.some(isTextBlock)) {
        const text = value.map((one) => {
          if (isTextBlock(one)) return plain(one)
          const member = memberOf(type, one)
          return typeof one?.alt === 'string' && !excluded(member) && fieldsOf(member).some(({name}) => name === 'alt') ? `[${one.alt}]` : ''
        }).filter((one) => one.trim()).join('\n')
        if (text) lines.push(`${title}:\n${text}`)
      } else if (value.every((one) => typeof one === 'string')) {
        if (value.length && !type?.of?.some(excluded)) lines.push(`${title}: ${value.join(', ')}`)
      } else {
        for (const item of value) walk(item, memberOf(type, item), title)
      }
    } else if (typeof value === 'object' && !value._ref) {
      for (const field of fieldsOf(type)) {
        // A slug and a reference say nothing to a reader.
        if (['slug', 'reference', 'sanity.imageCrop', 'sanity.imageHotspot'].includes(core(field.type)) || field.name === 'asset') continue
        const name = field.type.title ?? field.name
        walk(value[field.name], field.type, title ? `${title}, ${name}` : name)
      }
    }
  }
  walk(value, type, '')
  const text = lines.join('\n')
  return text.length > MOST ? `${text.slice(0, MOST)}\n[…]` : text
}

/** The longest a field may be, when its validation says so. */
export function longest(type) {
  const found = [type?.validation].flat(3).flatMap((rule) => rule?._rules ?? []).filter(({flag, constraint}) => (flag === 'max' || flag === 'length') && Number.isInteger(constraint))
  return found.length ? Math.min(...found.map(({constraint}) => constraint)) : undefined
}

/** The paragraph styles a draft may use in this field. */
export function stylesOf(type) {
  const field = blockOf(type)?.fields?.find(({name}) => name === 'style')
  const known = (field?.type?.options?.list ?? []).map((one) => one?.value ?? one)
  const usable = known.filter((one) => /^(normal|h[1-6]|blockquote)$/.test(one))
  return usable.length ? usable : known.length ? [known[0]] : ['normal']
}

/**
 * Paragraphs in groups that a model can give back in one answer. Each is a
 * request of its own, so a long text takes several.
 */
export function groups(paragraphs, most = 6_000) {
  const all = []
  let size = Infinity
  for (const paragraph of paragraphs) {
    const long = paragraph.reduce((sum, {text}) => sum + text.length, 0)
    if (size + long > most) all.push([]), (size = 0)
    all.at(-1).push(paragraph)
    size += long
  }
  return all
}

export const key = () => Array.from(crypto.getRandomValues(new Uint8Array(6)), (byte) => byte.toString(16).padStart(2, '0')).join('')

/** New paragraphs, as the blocks this field takes. */
export const blocksFrom = (paragraphs, type) => paragraphs.map(({style, text}) => ({
  _type: blockOf(type).name, _key: key(), style, markDefs: [], children: [{_type: 'span', _key: key(), text, marks: []}],
}))

/**
 * What changes in a rich text field: the text of single spans, so that bold,
 * links, pictures and everything else stay. A span that somebody else has
 * changed or removed since is left alone, and counted.
 */
export function changes(before, texts, now) {
  const current = new Map(pieces(now).flat().map((one) => [`${one.block} ${one.span}`, one.text]))
  const patches = []
  let missed = 0
  before.flat().forEach(({block, span, text}, n) => {
    if (texts[n] === text) return
    if (current.get(`${block} ${span}`) !== text) missed++
    else patches.push({path: [{_key: block}, 'children', {_key: span}, 'text'], text: texts[n]})
  })
  return {patches, missed}
}
