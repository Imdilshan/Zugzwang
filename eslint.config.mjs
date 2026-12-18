import ts from 'typescript-eslint'

export default [
  { ignores: ['**/dist/**', '**/generated/**'] },
  ...ts.configs.recommended,
]
