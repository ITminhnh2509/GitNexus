/**
 * End-to-end coverage of NestJS `@Controller(...)` prefix joining in the
 * main ingestion pipeline (parse-worker.ts + routes.ts).
 *
 * Before this fix, NestJS `@Controller`/`@Get`/`@Post`/... decorator routes
 * were not emitted at all by the per-repo ingestion pipeline: the shared
 * TypeScript decorator query only produced a bare fragment capture
 * (`@decorator.arg`), while the route-decorator push logic required the
 * Python-only `@decorator.arg_str` / `@decorator.arg_expr` wrapper captures
 * to fire — so NestJS routes silently never reached the graph, regardless of
 * whether `@Controller` used the string or object form.
 */
import { describe, it, expect } from 'vitest';
import * as fs from 'node:fs';
import * as path from 'node:path';
import * as os from 'node:os';
import { runPipelineFromRepo } from '../../src/core/ingestion/pipeline.js';

async function routesFor(fileName: string, content: string) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'nestjs-controller-prefix-'));
  fs.mkdirSync(path.join(dir, 'src'), { recursive: true });
  fs.writeFileSync(path.join(dir, 'src', fileName), content);
  const result = await runPipelineFromRepo(dir, () => {}, {});
  return [...result.graph.nodes.values()]
    .filter((n) => n.label === 'Route')
    .map((n) => ({
      name: n.properties.name,
      method: n.properties.method,
      filePath: n.properties.filePath,
    }));
}

describe('NestJS @Controller prefix joining (main ingestion pipeline)', () => {
  it('joins an object-form @Controller prefix onto a @Get route', async () => {
    const routes = await routesFor(
      'wpm.controller.ts',
      `import { Controller, Get } from '@nestjs/common';

@Controller({ path: 'wpm', version: '1' })
export class WpmController {
  @Get('summary')
  getSummary() {
    return {};
  }
}
`,
    );

    expect(routes).toEqual([
      { name: '/wpm/summary', method: 'GET', filePath: 'src/wpm.controller.ts' },
    ]);
  }, 30_000);

  it('joins a string-form @Controller prefix onto a @Post route (pre-existing string-form path)', async () => {
    const routes = await routesFor(
      'orders.controller.ts',
      `import { Controller, Post } from '@nestjs/common';

@Controller('orders')
export class OrdersController {
  @Post('create')
  create() {
    return {};
  }
}
`,
    );

    expect(routes).toEqual([
      { name: '/orders/create', method: 'POST', filePath: 'src/orders.controller.ts' },
    ]);
  }, 30_000);

  it('leaves a route with no enclosing @Controller unprefixed', async () => {
    const routes = await routesFor(
      'bare.ts',
      `import { Get } from '@nestjs/common';

export class BareHandler {
  @Get('ping')
  ping() {
    return {};
  }
}
`,
    );

    expect(routes).toEqual([{ name: '/ping', method: 'GET', filePath: 'src/bare.ts' }]);
  }, 30_000);

  it('ignores the version key of an object-form @Controller with no path key', async () => {
    const routes = await routesFor(
      'version-only.controller.ts',
      `import { Controller, Get } from '@nestjs/common';

@Controller({ version: '1' })
export class VersionOnlyController {
  @Get('health')
  health() {
    return {};
  }
}
`,
    );

    expect(routes).toEqual([
      { name: '/health', method: 'GET', filePath: 'src/version-only.controller.ts' },
    ]);
  }, 30_000);

  it('scopes each controller to its own prefix when two controllers share one file', async () => {
    const routes = await routesFor(
      'both.controller.ts',
      `import { Controller, Get, Post } from '@nestjs/common';

@Controller({ path: 'scrim-analytics' })
export class ScrimAnalyticsController {
  @Get('compare')
  compare() {
    return {};
  }
}

@Controller('compositions')
export class CompositionsController {
  @Post('compare')
  compare2() {
    return {};
  }
}
`,
    );

    const names = routes.map((r) => `${r.method} ${r.name}`).sort();
    expect(names).toEqual(['GET /scrim-analytics/compare', 'POST /compositions/compare']);
  }, 30_000);
});
