<script lang="ts">
import { computed, defineComponent, h, type VNode } from 'vue'
import { useI18n } from 'vue-i18n'
import { Image as ImageIcon, Square, SquareCheck } from '@lucide/vue'
import { parseMarkdown, type MdElement, type MdNode } from '@/utils/markdown'
import { isMiddleClick, openExternalFromEvent } from '@/utils/openExternal'

/**
 * Renders markdown: issue descriptions from the trackers, and task
 * descriptions at rest (see MarkdownEditor). Both go through the same allow-list.
 *
 * The tree comes from `parseMarkdown`, which allow-lists what may appear; this
 * turns it into vnodes. Deliberately not `v-html`: nothing here ever builds an
 * HTML string, so there is no point at which markup from a third party could
 * become markup in our window. See the note at the top of utils/markdown.ts.
 */
export default defineComponent({
  name: 'MarkdownView',
  props: {
    source: { type: String, required: true },
  },
  setup(props) {
    const { t } = useI18n()
    const nodes = computed(() => parseMarkdown(props.source))

    /** Every link leaves the app, so all three gestures land in the browser. */
    function link(href: string, children: (VNode | string)[], extra: Record<string, unknown> = {}) {
      return h(
        'a',
        {
          href,
          target: '_blank',
          rel: 'noreferrer',
          // no href means markdown-it refused the URL; render the text, not a
          // control that looks clickable and does nothing
          onClick: href ? (e: MouseEvent) => openExternalFromEvent(e, href) : undefined,
          onAuxclick: href
            ? (e: MouseEvent) => isMiddleClick(e) && openExternalFromEvent(e, href)
            : undefined,
          ...extra,
        },
        children,
      )
    }

    /** An image is offered as a link out — see `image()` in utils/markdown.ts. */
    function imageLink(el: MdElement): VNode {
      const label = el.children.filter((c) => typeof c === 'string').join('') || t('markdown.image')
      return link(el.attrs.href ?? '', [h(ImageIcon, { size: 13 }), label], { class: 'md-image' })
    }

    /** A checklist item draws its box; the marker was taken off the text. */
    function taskItem(el: MdElement): VNode {
      const checked = el.attrs.checked === 'true'
      return h('li', { class: ['md-task', { checked }] }, [
        h(checked ? SquareCheck : Square, { size: 13, class: 'md-check' }),
        h('span', render(el.children)),
      ])
    }

    function toVNode(node: MdNode): VNode | string {
      if (typeof node === 'string') return node
      if (node.tag === 'img-link') return imageLink(node)
      if (node.tag === 'li' && node.attrs.checked) return taskItem(node)
      if (node.tag === 'a')
        return link(node.attrs.href ?? '', render(node.children), {
          title: node.attrs.title,
        })
      return h(node.tag, node.attrs, node.children.length ? render(node.children) : undefined)
    }

    function render(nodes: MdNode[]): (VNode | string)[] {
      return nodes.map(toVNode)
    }

    return () => h('div', { class: 'markdown', 'data-test': 'markdown' }, render(nodes.value))
  },
})
</script>

<style scoped>
/* Reads as prose in a narrow panel: tight leading, no first/last margin so the
   block sits flush in whatever laid it out. */
.markdown {
  font-size: 0.85rem;
  line-height: 1.5;
  color: var(--text);
  overflow-wrap: anywhere;
}
.markdown :deep(> :first-child) {
  margin-top: 0;
}
.markdown :deep(> :last-child) {
  margin-bottom: 0;
}
.markdown :deep(p),
.markdown :deep(ul),
.markdown :deep(ol),
.markdown :deep(blockquote),
.markdown :deep(pre),
.markdown :deep(table) {
  margin: 0 0 var(--space-2);
}
/* headings step down gently — an issue description is not a document, and a
   full h1 next to the panel's own title would compete with it */
.markdown :deep(h1),
.markdown :deep(h2),
.markdown :deep(h3),
.markdown :deep(h4),
.markdown :deep(h5),
.markdown :deep(h6) {
  margin: var(--space-3) 0 var(--space-1);
  font-size: 0.9rem;
  font-weight: 600;
  line-height: 1.3;
}
.markdown :deep(ul),
.markdown :deep(ol) {
  padding-left: var(--space-4);
}
.markdown :deep(li) {
  margin: 2px 0;
}
.markdown :deep(blockquote) {
  padding-left: var(--space-3);
  border-left: 2px solid var(--border);
  color: var(--text-muted);
}
.markdown :deep(code) {
  font-family: var(--font-mono, monospace);
  font-size: 0.9em;
  padding: 1px 4px;
  border-radius: var(--radius-sm);
  background: color-mix(in srgb, var(--text) 8%, transparent);
}
/* the block form scrolls rather than wrapping: broken indentation makes a
   stack trace harder to read than a scrollbar does */
.markdown :deep(pre) {
  padding: var(--space-2);
  border-radius: var(--radius-sm);
  background: color-mix(in srgb, var(--text) 6%, transparent);
  overflow-x: auto;
}
.markdown :deep(pre code) {
  padding: 0;
  background: none;
  white-space: pre;
}
.markdown :deep(hr) {
  margin: var(--space-3) 0;
  border: none;
  border-top: 1px solid var(--border);
}
.markdown :deep(a) {
  color: var(--primary);
  text-decoration: none;
}
.markdown :deep(a:hover) {
  text-decoration: underline;
}
.markdown :deep(table) {
  border-collapse: collapse;
  font-size: 0.95em;
}
.markdown :deep(th),
.markdown :deep(td) {
  padding: 2px var(--space-2);
  border: 1px solid var(--border);
  text-align: left;
}
.markdown :deep(th) {
  font-weight: 600;
  background: color-mix(in srgb, var(--text) 5%, transparent);
}

/* ---- the two nodes with no markdown equivalent ---- */
/* an attachment: a chip that says what it is and opens it outside the app */
.markdown :deep(.md-image) {
  display: inline-flex;
  align-items: center;
  gap: var(--space-1);
  vertical-align: middle;
  padding: 1px var(--space-2);
  border: 1px solid var(--border);
  border-radius: var(--radius-sm);
  color: var(--text-muted);
}
.markdown :deep(.md-image:hover) {
  color: var(--text);
  text-decoration: none;
  border-color: var(--primary);
}
/* checklists lose their bullet — the box is the marker */
.markdown :deep(.md-task) {
  display: flex;
  align-items: flex-start;
  gap: var(--space-1);
  list-style: none;
  margin-left: calc(var(--space-4) * -1);
}
.markdown :deep(.md-check) {
  flex: 0 0 auto;
  margin-top: 3px;
  color: var(--text-muted);
}
.markdown :deep(.md-task.checked) {
  color: var(--text-muted);
  text-decoration: line-through;
}
</style>
