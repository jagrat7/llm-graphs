/** Globals a test could overwrite to fake what a function reaches, such as `globalThis.fetch`. */
const GLOBALS = new Set(["globalThis", "window", "global", "self"])

const noUnitTestMocks = {
  meta: {
    type: "problem",
    docs: {
      description:
        "Forbid mocks, stubs, spies and fake timers in unit tests, which test a function on its inputs alone",
    },
    schema: [],
    messages: {
      vi: "`vi.{{name}}` fakes part of what a unit test runs. Test the function on its inputs, or move the test to an `.integration.test` file and fake only the network, clock or browser there.",
      global:
        "Overwriting `{{name}}` fakes part of what a unit test runs. Test the function on its inputs, or move the test to an `.integration.test` file and fake only the network, clock or browser there.",
    },
  },

  create(context) {
    return {
      MemberExpression(node) {
        if (node.object.type !== "Identifier" || node.object.name !== "vi") return
        const name = node.property.type === "Identifier" ? node.property.name : "…"
        context.report({ node, messageId: "vi", data: { name } })
      },

      AssignmentExpression(node) {
        const target = node.left
        if (target.type !== "MemberExpression" || target.object.type !== "Identifier") return
        if (!GLOBALS.has(target.object.name)) return
        const property = target.property.type === "Identifier" ? target.property.name : "…"
        context.report({
          node,
          messageId: "global",
          data: { name: `${target.object.name}.${property}` },
        })
      },
    }
  },
}

export default noUnitTestMocks
