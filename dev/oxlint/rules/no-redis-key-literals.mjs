/** Redis keys live in src/packages/contracts, so the server, scripts and tests can't drift apart. */
const KEY_PREFIX = "llm-scores:"

const noRedisKeyLiterals = {
  meta: {
    type: "problem",
    docs: { description: "Forbid spelling out a Redis key outside src/packages/contracts" },
    schema: [],
    messages: {
      key: "`{{text}}` spells out a Redis key. Import it, or `sourceCacheKey(...)`, from `#/packages/contracts`.",
    },
  },

  create(context) {
    function check(node, text) {
      if (typeof text === "string" && text.includes(KEY_PREFIX))
        context.report({ node, messageId: "key", data: { text: text.slice(0, 60) } })
    }
    return {
      Literal(node) {
        check(node, node.value)
      },
      TemplateElement(node) {
        check(node, node.value.cooked)
      },
    }
  },
}

export default noRedisKeyLiterals
