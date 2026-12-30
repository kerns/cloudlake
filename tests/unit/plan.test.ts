import {describe, expect, it} from 'vitest'
import {ImageParamError, chooseFormat, colour, isPlain, planImage, quality} from '../../packages/server/src/media/plan'

const source = {width: 400, height: 300}
const plan = (search: string) => planImage(new URLSearchParams(search), source)
const size = (search: string) => {
  const {canvas} = plan(search)
  return `${canvas.width}x${canvas.height}`
}

describe('the size of the answer', () => {
  it.each([
    ['w=100', '100x75'],
    ['h=150', '200x150'],
    ['w=800', '800x600'],
    ['w=800&fit=max', '400x300'],
    ['w=100&dpr=2', '200x150'],
    ['w=200&h=200', '200x150'],
    ['w=200&h=200&fit=crop', '200x200'],
    ['w=200&h=200&fit=fill', '200x200'],
    ['w=600&h=600&fit=fillmax', '600x600'],
    ['w=200&h=50&fit=scale', '200x50'],
    ['w=600&h=600&fit=min', '300x300'],
    ['or=90', '300x400'],
    ['or=90&w=150', '150x200'],
    ['rect=100,50,200,100', '200x100'],
    ['rect=100,50,200,100&w=50', '50x25'],
    ['w=100&pad=10', '100x80'],
    ['w=20000', '8192x6144'],
  ])('%s', (search, expected) => expect(size(search)).toBe(expected))
})

describe('the part that is kept', () => {
  it.each([
    ['w=100&h=100&fit=crop', {left: 50, top: 0, width: 300, height: 300}],
    ['w=100&h=100&fit=crop&crop=left', {left: 0, top: 0, width: 300, height: 300}],
    ['w=100&h=100&fit=crop&crop=right', {left: 100, top: 0, width: 300, height: 300}],
    ['w=400&h=100&fit=crop&crop=top', {left: 0, top: 0, width: 400, height: 100}],
    ['w=400&h=100&fit=crop&crop=bottom', {left: 0, top: 200, width: 400, height: 100}],
    ['w=100&h=100&fit=crop&crop=focalpoint&fp-x=0.9&fp-y=0.5', {left: 100, top: 0, width: 300, height: 300}],
    ['w=50&h=100&fit=crop&crop=focalpoint&fp-x=0.75&fp-y=0.5', {left: 225, top: 0, width: 150, height: 300}],
    ['rect=100,50,200,100', {left: 100, top: 50, width: 200, height: 100}],
    ['rect=100,50,200,100&w=50&h=50&fit=crop', {left: 150, top: 50, width: 100, height: 100}],
    ['rect=350,250,200,200', {left: 350, top: 250, width: 50, height: 50}],
  ])('%s', (search, expected) => expect(plan(search).crop).toEqual(expected))

  it('is everything when nothing is cut', () => expect(plan('w=100').crop).toBeUndefined())
  it('refuses a rectangle outside the picture', () => {
    expect(() => plan('rect=500,0,10,10')).toThrow(ImageParamError)
    expect(() => plan('w=10&h=20&fit=crop&crop=focalpoint&fp-x=2')).toThrow(ImageParamError)
  })
})

describe('formats, quality and colours', () => {
  const format = (search: string, accept = '') => chooseFormat(new URLSearchParams(search), 'png', accept)
  it('answers in the format asked for, else the picture’s own', () => {
    expect(format('fm=webp')).toEqual({format: 'webp', negotiated: false})
    expect(format('')).toEqual({format: 'png', negotiated: false})
    expect(format('auto=format', 'image/avif,image/webp')).toEqual({format: 'webp', negotiated: true})
    expect(format('auto=format', 'image/png')).toEqual({format: 'png', negotiated: true})
  })
  it('keeps quality within 1 to 100', () => {
    expect(quality(new URLSearchParams('q=30'), 'jpg')).toBe(30)
    expect(quality(new URLSearchParams('q=900'), 'jpg')).toBe(100)
    expect(quality(new URLSearchParams(''), 'webp')).toBe(75)
    expect(quality(new URLSearchParams('q=30'), 'png')).toBeUndefined()
  })
  it('reads colours', () => {
    expect(colour('f00')).toBe('#ff0000')
    expect(colour('80ff0000')).toBe('rgba(255,0,0,0.502)')
    expect(colour('url(x)')).toBeUndefined()
  })
  it('knows the original from a changed picture', () => {
    expect(isPlain(new URLSearchParams('dl=a.png'))).toBe(true)
    expect(isPlain(new URLSearchParams('w=1'))).toBe(false)
  })
})
