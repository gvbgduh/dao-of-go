declare module '@sabaki/sgf' {
  export interface SgfNode {
    id?: number | string;
    data: Record<string, string[]>;
    parentId?: number | string | null;
    children: SgfNode[];
  }

  export function parse(
    input: string,
    options?: {
      getId?: () => number | string;
      dictionary?: Record<string, SgfNode>;
      onNodeCreated?: (arg: { node: SgfNode }) => void;
    },
  ): SgfNode[];

  export function stringify(
    nodes: SgfNode | SgfNode[],
    options?: {
      linebreak?: string;
      indent?: string;
      level?: number;
    },
  ): string;

  export function parseVertex(input: string): [number, number];
  export function stringifyVertex(vertex: [number, number]): string;
  export function parseCompressedVertices(input: string): Array<[number, number]>;
  export function escapeString(input: string): string;
  export function unescapeString(input: string): string;
}
