import { afterEach, describe, it, expect } from 'vitest'
import {
  extractPlainText,
  getSelectionPlainText,
  setSelectionOffsets,
} from '../lib/contenteditable'

describe('extractPlainText', () => {
  it('returns text content for plaintext-only contenteditable', () => {
    const el = document.createElement('div')
    el.contentEditable = 'plaintext-only'
    el.textContent = 'line one\n\nline two'
    expect(extractPlainText(el)).toBe('line one\n\nline two')
  })

  it('preserves empty lines in plaintext-only contenteditable', () => {
    const el = document.createElement('div')
    el.contentEditable = 'plaintext-only'
    el.textContent = 'a\n\n\nb'
    expect(extractPlainText(el)).toBe('a\n\n\nb')
  })

  it('extracts text from contenteditable block structure without double-counting empty blocks', () => {
    const el = document.createElement('div')
    el.contentEditable = 'true'
    el.innerHTML = '<div>line one</div><div><br></div><div>line two</div>'
    expect(extractPlainText(el)).toBe('line one\n\nline two\n')
  })

  it('preserves multiple empty lines in contenteditable block structure', () => {
    const el = document.createElement('div')
    el.contentEditable = 'true'
    el.innerHTML =
      '<div>a</div><div><br></div><div><br></div><div>b</div>'
    expect(extractPlainText(el)).toBe('a\n\n\nb\n')
  })

  it('converts mid-block br tags to newlines', () => {
    const el = document.createElement('div')
    el.contentEditable = 'true'
    el.innerHTML = '<div>line one<br>line two</div>'
    expect(extractPlainText(el)).toBe('line one\nline two\n')
  })
})

describe('prompt selection offsets', () => {
  afterEach(() => {
    window.getSelection()?.removeAllRanges()
    document.body.replaceChildren()
  })

  it('maps offsets through plaintext-only newlines', () => {
    const el = document.createElement('div')
    document.body.append(el)
    el.contentEditable = 'plaintext-only'
    el.textContent = 'one\n/review @src/app.ts'

    setSelectionOffsets(el, 4, 11)
    expect(getSelectionPlainText(el)).toBe('/review')
    setSelectionOffsets(el, 12, 23)
    expect(getSelectionPlainText(el)).toBe('@src/app.ts')
  })

  it('maps offsets through fallback block and br newlines', () => {
    const el = document.createElement('div')
    document.body.append(el)
    el.contentEditable = 'true'
    el.innerHTML = '<div>first</div><div>/review<br>@file</div>'

    expect(extractPlainText(el)).toBe('first\n/review\n@file\n')
    setSelectionOffsets(el, 6, 13)
    expect(getSelectionPlainText(el)).toBe('/review')
    setSelectionOffsets(el, 14, 19)
    expect(getSelectionPlainText(el)).toBe('@file')
  })

  it('clamps out-of-bounds offsets and ignores a collapsed selection', () => {
    const el = document.createElement('div')
    el.contentEditable = 'true'
    el.innerHTML = '<div>one</div><div>two</div>'

    document.body.append(el)
    setSelectionOffsets(el, -1, 2)
    expect(getSelectionPlainText(el)).toBe('on')
    setSelectionOffsets(el, 4, 4)
    expect(getSelectionPlainText(el)).toBeNull()
  })
})
