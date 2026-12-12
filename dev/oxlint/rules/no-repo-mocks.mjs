/** Integration tests fake only the process's edge: packages and node builtins, never this repo's modules. */
const MOCKERS = new Set(["mock", "doMock"])

const noRepoMocks = {
  meta: {
    type: "problem",
    docs: { description: "Forbid mocking this repo's own modules in integration tests" },
    schema: [],
    messages: {
      repoMock:
        '`vi.{{name}}("{{path}}")` replaces this repo\'s own code, so the test no longer runs it. Fake only the network, clock or browser APIs it reaches.',
    },
  },

  create(context) {
    return {
      CallExpression(node) {
        const callee = node.callee
        if (callee.type !== "MemberExpression" || callee.object.type !== "Identifier") return
        if (callee.object.name !== "vi" || callee.property.type !== "Identifier") return
        if (!MOCKERS.has(callee.property.name)) return
        const [target] = node.arguments
        if (target?.type !== "Literal" || typeof target.value !== "string") return
        if (!/^(?:#\/|\.{1,2}\/|\/)/.test(target.value)) return
        context.report({
          node,
          messageId: "repoMock",
          data: { name: callee.property.name, path: target.value },
        })
      },
    }
  },
}

export default noRepoMocks
