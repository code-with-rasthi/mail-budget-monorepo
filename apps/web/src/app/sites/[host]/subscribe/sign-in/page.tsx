import { SubscribePage, subscribePageMetadata } from "@/sites/subscribe-page";

// Waits for the site's published data, like the site's other pages.
export const instant = false;

type Props = { params: Promise<{ host: string }> };

export const generateMetadata = ({ params }: Props) => subscribePageMetadata(params);

export default function Page({ params }: Props) {
  return <SubscribePage params={params} step="sign-in" />;
}
