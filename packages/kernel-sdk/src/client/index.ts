export * from './hooks.tsx';
export * from './types.ts';
export * from './errors.ts';
export { Link, useNavigate, useRouter } from '@tanstack/react-router';
export { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { useParams as useRouterParams, useSearch as useRouterSearch } from '@tanstack/react-router';
/** Path params of the current route: `const { songId } = useParams()`. */
export const useParams = () => useRouterParams({ strict: false }) as Record<string, string>;
export const useSearch = () => useRouterSearch({ strict: false }) as Record<string, unknown>;
// Layout primitives (also importable from @hct/ui)
export { ToolLayout, PageHeader, UiLink } from '@hct/ui';
