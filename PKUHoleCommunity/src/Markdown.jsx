import React, { PureComponent } from 'react';
import MarkdownIt from 'markdown-it';
import hljs from 'highlight.js';
import renderMathInElement from 'katex/contrib/auto-render';
import DOMPurify from 'dompurify';
import 'katex/dist/katex.min.css';
import 'highlight.js/styles/github.css';
import './Markdown.css';

/*
 * 帖子 / 评论正文的 Markdown 渲染（对齐新T树洞）。
 * - markdown-it 负责 Markdown 语法（加粗、列表、代码块、引用、内联图片…）
 * - highlight.js 给代码块上色；KaTeX 渲染 $..$ / $$..$$ 公式
 * - DOMPurify 过滤，禁用原始 HTML，避免 XSS
 * - 渲染后在文本节点里把 #标签 变成可点链接（跳过 code/pre/a/公式），
 *   点击复用全局 window.__hole_search；保持更自由的讨论环境，不做自动屏蔽。
 */
const md = new MarkdownIt({
  html: false,
  linkify: true,
  breaks: true,
  highlight: (str, lang) => {
    if (lang && hljs.getLanguage(lang)) {
      try {
        return (
          '<pre class="hljs"><code>' +
          hljs.highlight(str, { language: lang, ignoreIllegals: true }).value +
          '</code></pre>'
        );
      } catch (e) {
        /* fall through */
      }
    }
    return '<pre class="hljs"><code>' + md.utils.escapeHtml(str) + '</code></pre>';
  },
});

// 链接一律新标签页打开
const default_link_open =
  md.renderer.rules.link_open ||
  ((tokens, idx, options, env, self) => self.renderToken(tokens, idx, options));
md.renderer.rules.link_open = (tokens, idx, options, env, self) => {
  tokens[idx].attrSet('target', '_blank');
  tokens[idx].attrSet('rel', 'noopener noreferrer');
  return default_link_open(tokens, idx, options, env, self);
};

const TAG_RE = /(^|\s)(#(?=\d*[^\d#\s])[^#\s]{1,32})/g;
const HOLE_REF_RE =
  /(^|[\s(（[【])(#(\d+)(?:(##|#)(\d+))?)(?=$|[\s).,，。;；:：!?！？)）\]】])/g;

export class Markdown extends PureComponent {
  constructor(props) {
    super(props);
    this.ref = React.createRef();
    this.on_click_bound = this.on_click.bind(this);
  }

  componentDidMount() {
    this.enhance();
  }
  componentDidUpdate() {
    this.enhance();
  }

  enhance() {
    const el = this.ref.current;
    if (!el) return;
    try {
      renderMathInElement(el, {
        delimiters: [
          { left: '$$', right: '$$', display: true },
          { left: '$', right: '$', display: false },
          { left: '\\(', right: '\\)', display: false },
          { left: '\\[', right: '\\]', display: true },
        ],
        throwOnError: false,
      });
    } catch (e) {
      /* katex 不可用时忽略 */
    }
    this.linkify_hole_refs(el);
    this.linkify_tags(el);
  }

  linkify_hole_refs(root) {
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT, {
      acceptNode: (node) =>
        node.parentElement &&
        node.nodeValue.indexOf('#') !== -1 &&
        !node.parentElement.closest('a, code, pre, .katex, .hole-ref, .hole-ref-invalid')
          ? NodeFilter.FILTER_ACCEPT
          : NodeFilter.FILTER_REJECT,
    });
    const nodes = [];
    let n;
    while ((n = walker.nextNode())) nodes.push(n);
    nodes.forEach((node) => {
      const text = node.nodeValue;
      HOLE_REF_RE.lastIndex = 0;
      if (!HOLE_REF_RE.test(text)) return;
      HOLE_REF_RE.lastIndex = 0;
      const frag = document.createDocumentFragment();
      let last = 0;
      let m;
      while ((m = HOLE_REF_RE.exec(text))) {
        const start = m.index + m[1].length;
        if (start > last)
          frag.appendChild(document.createTextNode(text.slice(last, start)));
        const separator = m[4] || '';
        if (separator === '#') {
          const span = document.createElement('span');
          span.className = 'hole-ref hole-ref-invalid';
          span.textContent = m[2];
          frag.appendChild(span);
        } else if (this.props.holeLinks === false) {
          const strong = document.createElement('strong');
          strong.className = 'hole-ref hole-ref-static';
          strong.textContent = m[2];
          frag.appendChild(strong);
        } else {
          const a = document.createElement('a');
          a.className = 'hole-ref';
          a.href = `/?pid=${m[3]}`;
          a.setAttribute('data-hole-pid', m[3]);
          if (m[5]) a.setAttribute('data-hole-floor', m[5]);
          a.textContent = m[2];
          frag.appendChild(a);
        }
        last = start + m[2].length;
      }
      if (last < text.length)
        frag.appendChild(document.createTextNode(text.slice(last)));
      node.parentNode.replaceChild(frag, node);
    });
  }

  linkify_tags(root) {
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT, {
      acceptNode: (node) =>
        node.parentElement &&
        node.nodeValue.indexOf('#') !== -1 &&
        !node.parentElement.closest('a, code, pre, .katex')
          ? NodeFilter.FILTER_ACCEPT
          : NodeFilter.FILTER_REJECT,
    });
    const nodes = [];
    let n;
    while ((n = walker.nextNode())) nodes.push(n);
    nodes.forEach((node) => {
      const text = node.nodeValue;
      TAG_RE.lastIndex = 0;
      if (!TAG_RE.test(text)) return;
      TAG_RE.lastIndex = 0;
      const frag = document.createDocumentFragment();
      let last = 0;
      let m;
      while ((m = TAG_RE.exec(text))) {
        const start = m.index + m[1].length; // 跳过前导空白/开头
        if (start > last)
          frag.appendChild(document.createTextNode(text.slice(last, start)));
        const a = document.createElement('a');
        a.className = 'tag-link';
        a.setAttribute('data-tag', m[2]);
        a.textContent = m[2];
        frag.appendChild(a);
        last = start + m[2].length;
      }
      if (last < text.length)
        frag.appendChild(document.createTextNode(text.slice(last)));
      node.parentNode.replaceChild(frag, node);
    });
  }

  on_click(e) {
    const ref = e.target.closest('a[data-hole-pid]');
    if (ref) {
      e.preventDefault();
      e.stopPropagation();
      const pid = Number(ref.getAttribute('data-hole-pid'));
      const floor = Number(ref.getAttribute('data-hole-floor') || 0) || null;
      if (window.__hole_open_ref) window.__hole_open_ref(pid, floor);
      else window.location.href = `/?pid=${encodeURIComponent(pid)}`;
      return;
    }
    const tag = e.target.closest('a[data-tag]');
    if (tag) {
      e.preventDefault();
      e.stopPropagation();
      if (window.__hole_search) window.__hole_search(tag.getAttribute('data-tag'));
    }
  }

  render() {
    const html = DOMPurify.sanitize(md.render(this.props.text || ''), {
      ADD_ATTR: ['target'],
    });
    return (
      <div
        className="markdown-body"
        ref={this.ref}
        onClick={this.on_click_bound}
        dangerouslySetInnerHTML={{ __html: html }}
      />
    );
  }
}
