import noRedisKeyLiterals from "./rules/no-redis-key-literals.mjs"
import noRepoMocks from "./rules/no-repo-mocks.mjs"
import noServerDeepImports from "./rules/no-server-deep-imports.mjs"
import noThemeVariants from "./rules/no-theme-variants.mjs"
import noUnitTestMocks from "./rules/no-unit-test-mocks.mjs"
import onlyServiceExport from "./rules/only-service-export.mjs"
import pagesInRedisCheck from "./rules/pages-in-redis-check.mjs"
import testKind from "./rules/test-kind.mjs"
import uiComponentsHaveDemos from "./rules/ui-components-have-demos.mjs"
import useShowMore from "./rules/use-show-more.mjs"

const PLUGIN_NAME = "local"

const plugin = {
  meta: {
    name: PLUGIN_NAME,
  },
  rules: {
    "no-redis-key-literals": noRedisKeyLiterals,
    "no-repo-mocks": noRepoMocks,
    "no-server-deep-imports": noServerDeepImports,
    "no-theme-variants": noThemeVariants,
    "no-unit-test-mocks": noUnitTestMocks,
    "only-service-export": onlyServiceExport,
    "pages-in-redis-check": pagesInRedisCheck,
    "test-kind": testKind,
    "ui-components-have-demos": uiComponentsHaveDemos,
    "use-show-more": useShowMore,
  },
}

export default plugin
