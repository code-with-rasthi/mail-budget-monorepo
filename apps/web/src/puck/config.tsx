import type { Config } from "@puckeditor/core";

type Props = {
  Heading: { title: string };
  Text: { text: string };
};

export const config: Config<Props> = {
  components: {
    Heading: {
      fields: { title: { type: "text" } },
      defaultProps: { title: "Heading" },
      render: ({ title }) => <h1 className="px-4 py-6 text-4xl font-bold">{title}</h1>,
    },
    Text: {
      fields: { text: { type: "textarea" } },
      defaultProps: { text: "Write something here." },
      render: ({ text }) => <p className="px-4 py-2 text-lg leading-8">{text}</p>,
    },
  },
};
