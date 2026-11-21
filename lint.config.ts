import { definePlugin } from "vite-plus/lint/plugins";

export default definePlugin({
  meta: { name: "ultra-planning" },
  rules: {
    "restricted-typescript-syntax": {
      create(context) {
        return {
          TSUnknownKeyword(node) {
            context.report({
              node,
              message: "Explicit unknown is banned. Model the type or parse it with Zod.",
            });
          },
          TSEnumDeclaration(node) {
            context.report({
              node,
              message: "Use a union of literals or an as const object.",
            });
          },
        };
      },
    },
  },
});
