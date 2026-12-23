import { sanitizeHtml } from '../sanitizeHtml'

describe('sanitizeHtml', () => {
  describe('empty input', () => {
    it('should return an empty string for null', () => {
      expect(sanitizeHtml(null)).toBe('')
    })

    it('should return an empty string for undefined', () => {
      expect(sanitizeHtml(undefined)).toBe('')
    })

    it('should return an empty string for an empty string', () => {
      expect(sanitizeHtml('')).toBe('')
    })
  })

  describe('allowed CMS formatting', () => {
    it('should keep a paragraph with strong', () => {
      expect(sanitizeHtml('<p>Hello <strong>world</strong></p>')).toBe(
        '<p>Hello <strong>world</strong></p>',
      )
    })

    it('should keep an https anchor and force rel="noopener noreferrer"', () => {
      const result = sanitizeHtml(
        '<a href="https://example.com/page" rel="nofollow">Read more</a>',
      )
      expect(result).toBe(
        '<a href="https://example.com/page" rel="noopener noreferrer">Read more</a>',
      )
    })

    it('should keep an image with an https src, alt, width, and height', () => {
      expect(
        sanitizeHtml(
          '<img src="https://example.com/photo.jpg" alt="A photo" width="100" height="50">',
        ),
      ).toBe(
        '<img src="https://example.com/photo.jpg" alt="A photo" width="100" height="50" />',
      )
    })

    it('should keep a simple table with th and td', () => {
      const html = '<table><tr><th>Name</th><td>Ada</td></tr></table>'
      expect(sanitizeHtml(html)).toBe(html)
    })

    it('should keep class and id on an allowed element', () => {
      expect(sanitizeHtml('<p class="intro" id="lead">Hello</p>')).toBe(
        '<p class="intro" id="lead">Hello</p>',
      )
    })
  })

  describe('disallowed active content', () => {
    it('should remove a script tag without emitting its contents as markup', () => {
      const result = sanitizeHtml('<script><img src=x onerror=alert(1)></script>')
      expect(result).not.toContain('<script')
      expect(result).not.toContain('<img')
    })

    it('should not keep a javascript: href', () => {
      const result = sanitizeHtml('<a href="javascript:alert(1)">click</a>')
      expect(result).not.toContain('javascript:')
      expect(result).toContain('click')
    })
  })

  describe('disallowed xmp contents', () => {
    it('should not emit markup from an xmp wrapper', () => {
      expect(sanitizeHtml('<xmp><img src=x onerror=alert(1)></xmp>')).not.toContain('<')
      expect(sanitizeHtml('<xmp><script>alert(1)</script></xmp>')).not.toContain('<')
    })

    it('should keep markup outside a discarded xmp wrapper', () => {
      expect(sanitizeHtml('<p>x</p><xmp><p>hello</p></xmp>')).toBe('<p>x</p>')
    })
  })

  describe('discarded iframe fallback', () => {
    it('should sanitize fallback text without throwing', () => {
      const input = '<iframe><p>fallback</p><iframe><p>inner</p>'
      let result = ''
      expect(() => {
        result = sanitizeHtml(input)
      }).not.toThrow()
      expect(result).toBe('<p>fallback</p><p>inner</p>')
      expect(result).not.toContain('<iframe')
    })

    it('should cap deeply nested discarded iframe fallback', () => {
      let result = ''
      expect(() => {
        result = sanitizeHtml('<iframe><p>x</p>'.repeat(2000))
      }).not.toThrow()
      expect(result).not.toContain('<iframe')
    })
  })
})
