/** A unit test stays only as a property (`it.prop`) or as a regression citing what it pins. */
const RUNNERS = new Set(["it", "test"])
const CITATION = /Regression:\s*(?:[0-9a-f]{7,40}\b|#\d+|https?:\/\/\S+)/i

function runnerOf(callee) {
  if (callee.type === "Identifier") return RUNNERS.has(callee.name) ? { modifier: null } : null
  if (callee.type !== "MemberExpression" || callee.object.type !== "Identifier") return null
  const modifier = callee.property.type === "Identifier" ? callee.property.name : null
  if (modifier === "each" && (RUNNERS.has(callee.object.name) || callee.object.name === "describe"))
    return { modifier }
  return RUNNERS.has(callee.object.name) ? { modifier } : null
}

const testKind = {
  meta: {
    type: "problem",
    docs: {
      description:
        "Keep a unit test only as a property or a cited regression, and loop over tables inside one test",
    },
    schema: [],
    messages: {
      uncited:
        "A unit test stays only as a property (`it.prop` from @fast-check/vitest) or as a regression for a real bug. Write it as a property, cite the bug in a comment right above it (`// Regression: <commit sha or #issue>, what broke`), move it to an `.integration.test` file, or delete it.",
      each: "Loop over the table inside one test instead of `.each`.",
    },
  },

  create(context) {
    const sourceCode = context.sourceCode
    return {
      CallExpression(node) {
        const runner = runnerOf(node.callee)
        if (runner == null || runner.modifier === "prop") return
        if (runner.modifier === "each") {
          context.report({ node, messageId: "each" })
          return
        }
        const statement = node.parent.type === "ExpressionStatement" ? node.parent : node
        const cited = sourceCode.getCommentsBefore(statement).some((c) => CITATION.test(c.value))
        if (!cited) context.report({ node: node.callee, messageId: "uncited" })
      },
    }
  },
}

export default testKind
