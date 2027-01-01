// The AI menu of a text field. It asks the Cloudlake for a proposal, shows it,
// and puts it into the document as an edit of the person who accepts it: into
// the draft, and into its history, like anything they type.
import {SparklesIcon} from '@sanity/icons/Sparkles'
import {Box, Button, Card, Dialog, Flex, Spinner, Stack, Text, TextInput} from '@sanity/ui'
import {useToast} from '@sanity/ui/toast'
import {createContext, createElement as h, useCallback, useContext, useEffect, useId, useMemo, useRef, useState} from 'react'
import {definePlugin, insert, pathToString, set, setIfMissing, useClient, useFormValue, useGetFormValue, useSchema} from 'sanity'
import {blocksFrom, changes, closed, groups, kindOf, longest, outline, pieces, stylesOf} from './text.js'

/** The nearest text field around: which one, whether it has text, and how to open its dialog. */
const Field = createContext(undefined)

const TASKS = {
  suggest: {title: 'Suggest', head: (field) => `Suggest: ${field}`, task: 'suggest', at: 'once', wish: 'Anything it should say, or how (optional)'},
  describe: {title: 'Describe the image', head: (field) => `Describe the image: ${field}`, task: 'suggest', at: 'once', wish: 'What matters in the picture (optional)'},
  draft: {title: 'Write a draft…', head: (field) => `Write a draft: ${field}`, task: 'draft', wish: 'What it should be about (optional)'},
  improve: {title: 'Improve', head: (field) => `Improve: ${field}`, task: 'edit', edit: 'improve', at: 'once', wish: 'What to pay attention to (optional)'},
  shorten: {title: 'Shorten', head: (field) => `Shorten: ${field}`, task: 'edit', edit: 'shorten', at: 'once', wish: 'What has to stay (optional)'},
  proofread: {title: 'Correct spelling and grammar', head: (field) => `Correct: ${field}`, task: 'edit', edit: 'proofread', at: 'once'},
  change: {title: 'Change…', head: (field) => `Change: ${field}`, task: 'edit', needs: true, wish: 'What to change, such as “less formal”'},
}

const isImage = (value) => typeof value?.asset?._ref === 'string' && value.asset._ref.startsWith('image-')

const NOWHERE = {type: 'action', title: 'AI', hidden: true, onAction() {}}
const fieldAction = {
  name: 'cloudlake-ai',
  useAction({path}) {
    const field = useContext(Field)
    // A field without text, in a block of a rich text field, sees the context of that one.
    const mine = field && field.key === pathToString(path) ? field : undefined
    return useMemo(() => {
      if (!mine) return NOWHERE
      const {kind, filled, image, open} = mine
      const names = [
        ...(kind === 'blocks' ? (filled ? [] : ['draft']) : [image ? 'describe' : 'suggest']),
        ...(filled ? ['improve', 'shorten', 'proofread', 'change'] : []),
      ]
      return {
        type: 'group', title: 'AI', icon: SparklesIcon, renderAsButton: true,
        children: names.map((name) => ({type: 'action', title: TASKS[name].title, onAction: () => open(name)})),
      }
    }, [mine])
  },
}

function FieldWithAi(props) {
  const {kind, guide, ...field} = props
  const {path, value, inputProps} = field
  const key = pathToString(path)
  // Only what a field lies in, not the document: this runs for every text field, at every key press.
  const around = useFormValue(path.length > 1 ? path.slice(0, -1) : ['_type'])
  const documentValue = useGetFormValue()
  const schema = useSchema()
  const shut = useMemo(() => {
    const document = documentValue([])
    return closed(document, schema.get(document?._type), path)
    // Where a field lies does not change while it is on the screen.
  }, [documentValue, schema, key])
  const image = isImage(around) ? around.asset._ref : undefined
  const filled = kind === 'blocks' ? pieces(value).length > 0 : Boolean(value?.trim())
  const readOnly = Boolean(inputProps.readOnly)
  const [task, open] = useState()
  const input = useRef(undefined)
  input.current = inputProps
  const close = useCallback(() => {
    open(undefined)
    // Back to where the editor came from, once the dialog is gone.
    setTimeout(() => (input.current?.elementProps?.ref?.current?.focus ? input.current.elementProps.ref.current.focus() : input.current?.onPathFocus?.([])))
  }, [])
  const context = useMemo(() => (readOnly || shut ? undefined : {key, kind, filled, image, open}), [readOnly, shut, key, kind, filled, image])
  return h(Field.Provider, {value: context},
    field.renderDefault(field),
    task && !readOnly && h(Proposal, {key: task, name: task, kind, guide, image, field, close}))
}

function Proposal({name, kind, guide, image, field, close}) {
  const {title, name: fieldName, value, schemaType, inputProps: {onChange}} = field
  const {head, task, edit, at, needs, wish: hint} = TASKS[name]
  const id = useId()
  const client = useClient({apiVersion: '2025-02-19'})
  const documentValue = useGetFormValue()
  const schema = useSchema()
  const toast = useToast()
  const [wish, setWish] = useState('')
  const [{state, answer, before, image: seen, error}, setResult] = useState({state: at ? 'busy' : 'idle'})
  const running = useRef(undefined)
  const named = title ?? fieldName

  const run = useCallback(async (instruction) => {
    running.current?.abort()
    const mine = (running.current = new AbortController())
    const document = documentValue([])
    const type = schema.get(document?._type)
    const before = kind === 'blocks' ? pieces(value) : [[{text: value ?? ''}]]
    setResult({state: 'busy'})
    try {
      const ask = (paragraphs) => client.request({
        method: 'POST', uri: `/ai/write/${client.config().dataset}`, signal: mine.signal, timeout: 120_000,
        body: {
          task, edit, type: type?.title ?? document?._type ?? '', document: outline(document, type),
          field: {title: named, description: typeof schemaType.description === 'string' ? schemaType.description : undefined, long: kind !== 'line', max: longest(schemaType)},
          ...(task === 'edit' && {texts: paragraphs.map((paragraph) => paragraph.map(({text}) => text))}),
          ...(task === 'draft' && {styles: stylesOf(schemaType)}),
          ...(name === 'describe' && {image}),
          ...(instruction && {instruction}), ...(guide && {guide}),
        },
      })
      const answer = task === 'edit' ? {texts: (await Promise.all(groups(before).map(ask))).flatMap(({texts}) => texts)} : await ask()
      if (!mine.signal.aborted) setResult({state: 'done', answer, before, image})
    } catch (problem) {
      if (mine.signal.aborted) return
      mine.abort()
      setResult({state: 'failed', error: problem?.response?.body?.message ?? problem?.message ?? 'It did not work. Try again.'})
    }
  }, [client, documentValue, schema, value, kind, task, edit, name, image, guide, named, schemaType])

  useEffect(() => {
    if (at) run()
    return () => running.current?.abort()
    // Once, when the dialog opens.
  }, [])

  const late = () => toast.push({status: 'warning', title: 'The field was changed in the meantime', description: 'Nothing was replaced. Ask again.'})
  const replace = (text) => {
    if ((value ?? '') !== before[0][0].text || image !== seen) return late()
    onChange(set(kind === 'line' ? text.replace(/\s*\n\s*/g, ' ') : text))
    close()
  }
  const accept = () => {
    if (task === 'draft') {
      if (pieces(value).length) return late()
      onChange([setIfMissing([]), insert(blocksFrom(answer.paragraphs, schemaType), 'after', [-1])])
    } else if (kind === 'blocks') {
      const {patches, missed} = changes(before, answer.texts, value)
      if (patches.length) onChange(patches.map(({path, text}) => set(text, path)))
      if (missed) toast.push({status: 'warning', title: `${missed} ${missed === 1 ? 'piece' : 'pieces'} left as they are`, description: 'Somebody changed them in the meantime.'})
    } else {
      return replace(answer.texts[0])
    }
    close()
  }

  const busy = state === 'busy'
  const same = state === 'done' && task === 'edit' && answer.texts.every((text, n) => text === before.flat()[n].text)
  const submit = (event) => {
    event.preventDefault()
    // The dialog is elsewhere on the page, but React still counts it as part of the form.
    event.stopPropagation()
    if (!busy && !(needs && !wish.trim())) run(wish.trim())
  }

  return h(Dialog, {
    // Studio's own would go to the first button, which closes it.
    __unstable_autoFocus: !hint,
    id, width: 1, header: head(named), onClose: close, animate: true,
    footer: h(Flex, {gap: 2, justify: 'flex-end', padding: 3},
      h(Button, {
        ...(hint ? {type: 'submit', form: `${id}-form`} : {type: 'button', onClick: () => run()}), mode: state === 'idle' || (needs && state !== 'done') ? 'default' : 'ghost', tone: state === 'idle' ? 'primary' : 'default',
        text: state === 'idle' ? 'Write' : 'Try again', disabled: busy || (needs && !wish.trim()),
      }),
      state === 'done' && task !== 'suggest' && !same && h(Button, {tone: 'primary', text: task === 'draft' ? 'Insert' : 'Replace', onClick: accept})),
  },
  h(Box, {padding: 4},
    h(Stack, {gap: 4},
      hint && h('form', {id: `${id}-form`, onSubmit: submit},
        h(Stack, {gap: 3},
          h(Text, {as: 'label', htmlFor: `${id}-wish`, size: 1, weight: 'medium'}, 'Instructions'),
          h(TextInput, {id: `${id}-wish`, value: wish, placeholder: hint, maxLength: 2000, autoFocus: true, onChange: (event) => setWish(event.currentTarget.value)}))),
      h('div', {'aria-live': 'polite', 'aria-busy': busy},
        busy && h(Flex, {align: 'center', gap: 3, paddingY: 3}, h(Spinner, {muted: true}), h(Text, {muted: true, size: 1}, 'Writing…')),
        state === 'failed' && h(Card, {tone: 'critical', padding: 3, radius: 2, border: true}, h(Text, {size: 1}, error)),
        same && h(Text, {size: 1, muted: true}, edit === 'proofread' ? 'No mistakes found.' : 'Nothing to change.'),
        state === 'done' && task === 'suggest' && h(Proposals, {now: value, proposals: answer.proposals, most: longest(schemaType), choose: replace}),
        state === 'done' && task === 'draft' && h(Draft, {paragraphs: answer.paragraphs}),
        state === 'done' && task === 'edit' && !same && h(Changes, {before, texts: answer.texts})))))
}

function Proposals({now, proposals, most, choose}) {
  return h(Stack, {gap: 3},
    now && h(Version, {name: 'Now', text: now, muted: true}),
    h(Text, {size: 1, muted: true}, now ? 'Choose one to replace it.' : 'Choose one to use it.'),
    h(Stack, {gap: 2}, proposals.map((text) => h(Button, {
      key: text, type: 'button', mode: 'ghost', justify: 'flex-start', padding: 3, width: 'fill', onClick: () => choose(text), style: {textAlign: 'start'},
    }, h(Stack, {gap: 3},
      h(Text, {size: 2, style: {whiteSpace: 'pre-wrap'}}, text),
      most && text.length > most && h(Text, {size: 1, muted: true}, `${text.length} characters; the field takes ${most}`))))))
}

const Draft = ({paragraphs}) => h(Card, {padding: 4, radius: 2, border: true}, h(Stack, {gap: 4}, paragraphs.map(({style, text}, n) =>
  h(Text, {key: n, size: /^h[1-3]$/.test(style) ? 3 : 2, weight: /^h\d$/.test(style) ? 'semibold' : undefined}, text))))

/** Every paragraph that changes, as it is and as it would be. */
function Changes({before, texts}) {
  let n = 0
  const all = before.map((paragraph) => ({old: paragraph.map(({text}) => text).join(''), now: paragraph.map(() => texts[n++]).join('')}))
  return h(Stack, {gap: 4}, all.filter(({old, now}) => old !== now).map(({old, now}, at) => h(Stack, {key: at, gap: 2},
    h(Version, {name: 'Now', text: old, muted: true}), h(Version, {name: 'New', text: now}))))
}
const Version = ({name, text, muted}) => h(Card, {padding: 3, radius: 2, border: true, tone: muted ? 'transparent' : 'default'},
  h(Stack, {gap: 3}, h(Text, {size: 1, muted: true, weight: 'medium'}, name), h(Text, {size: 2, muted, style: {whiteSpace: 'pre-wrap'}}, text)))

/** `guide`: the house style, sent with every request. */
export const ai = definePlugin((options) => ({
  name: '@kerns/cloudlake-studio-ai',
  document: {unstable_fieldActions: (all) => [...all, fieldAction]},
  form: {
    components: {
      field: (props) => {
        const kind = kindOf(props.schemaType)
        return kind ? h(FieldWithAi, {...props, kind, guide: options?.guide}) : props.renderDefault(props)
      },
    },
  },
}))
