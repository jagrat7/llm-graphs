/** A "Show more" / "Show less" toggle is ShowMore's job: it caps by height and defers the rest. */
const COPY = /^\s*show (more|less)\b/i

const useShowMore = {
  meta: {
    type: "problem",
    docs: {
      description: "Use ShowMore from show-more.tsx instead of a hand-made Show more toggle",
    },
    schema: [],
    messages: {
      copy: "`{{text}}` hand-makes a Show more toggle. Wrap the content in `ShowMore` (and the part past the cut in `ShowMoreRest`) from `#/ui/components/show-more`, which caps it, fades the edge, keeps the toggle reachable and leaves the rest out of the server render.",
    },
  },

  create(context) {
    function check(node, text) {
      if (typeof text === "string" && COPY.test(text))
        context.report({ node, messageId: "copy", data: { text: text.trim().slice(0, 40) } })
    }
    return {
      JSXText(node) {
        check(node, node.value)
      },
      Literal(node) {
        if (node.parent?.type !== "ImportDeclaration") check(node, node.value)
      },
      TemplateElement(node) {
        check(node, node.value.cooked)
      },
    }
  },
}

export default useShowMore
