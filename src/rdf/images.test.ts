import { describe, expect, it } from 'vitest'
import { picturePage, pictureUrl, pictureWidth } from './images'

const GANDHI = 'http://commons.wikimedia.org/wiki/Special:FilePath/Mahatma-Gandhi%2C_studio%2C_1931.jpg'

describe('picture addresses', () => {
  it('asks Commons for a scaled copy, over https', () => {
    expect(pictureUrl(GANDHI, 480)).toBe('https://commons.wikimedia.org/wiki/Special:FilePath/Mahatma-Gandhi%2C_studio%2C_1931.jpg?width=480')
  })

  it('replaces a width the link already asks for, rather than adding a second', () => {
    expect(pictureUrl(GANDHI + '?width=640', 320)).toBe(pictureUrl(GANDHI, 320))
    expect(pictureUrl(GANDHI.replace('http:', 'https:') + '?width=640#x', 320)).toBe(pictureUrl(GANDHI, 320))
  })

  it('leaves any other address as it is', () => {
    const thumb = 'http://commons.wikimedia.org/wiki/Special:FilePath/Foo.jpg'.replace('Special:FilePath', 'File')
    expect(pictureUrl(thumb, 320)).toBe(thumb)
    expect(pictureUrl('https://example.org/pictures/a.png?size=big', 320)).toBe('https://example.org/pictures/a.png?size=big')
  })

  it('names the Commons file page, and nothing for other addresses', () => {
    expect(picturePage(GANDHI + '?width=640')).toBe('https://commons.wikimedia.org/wiki/File:Mahatma-Gandhi%2C_studio%2C_1931.jpg')
    expect(picturePage('https://example.org/a.png')).toBeUndefined()
  })

  it('rounds the width asked for up to a step, for the screen, within a limit', () => {
    expect(pictureWidth(356)).toBe(480)
    expect(pictureWidth(356, 2)).toBe(800)
    expect(pictureWidth(0)).toBe(160)
    expect(pictureWidth(2000, 2)).toBe(2560)
    expect(pictureWidth(400, 1, 2560, 100)).toBe(400)
  })
})
