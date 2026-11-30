import { defineConfig } from 'astro/config';
import mdx from '@astrojs/mdx';

export default defineConfig({
  site: 'https://nitesh77.surge.sh',
  base: '/',
  output: 'static',
  trailingSlash: 'always',
  integrations: [
    mdx(),
    {
      name: 'isolated-vite-dev-cache',
      hooks: {
        'astro:config:setup': ({ command, updateConfig }) => {
          // Astro check and build can run a separate Vite server to sync content.
          if (command === 'dev') updateConfig({ vite: { cacheDir: 'node_modules/.vite-dev' } });
        },
      },
    },
  ],
});
