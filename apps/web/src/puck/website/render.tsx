import type { Config, Data, DefaultComponents, DefaultRootRenderProps } from "@puckeditor/core";
import { Render } from "@puckeditor/core/rsc";
import { useMemo } from "react";

export function WebsiteRender({ config, data }: {
  config: Config;
  data: Data<DefaultComponents, Record<string, unknown>>;
}) {
  const viewConfig = useMemo<Config>(() => {
    const Root = config.root?.render;
    return {
      ...config,
      root: {
        ...config.root,
        // Keep the full Puck renderer's root drop-zone element for existing layouts and CSS.
        render: ({ children, ...props }: DefaultRootRenderProps & { id: string }) => {
          const dropZone = <div>{children}</div>;
          return Root ? <Root {...props}>{dropZone}</Root> : dropZone;
        },
      },
    };
  }, [config]);
  return <Render config={viewConfig} data={{ ...data, root: data.root ?? {} }} />;
}
