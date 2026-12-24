export type NotificationOptions = {
  publicationId: string;
  path?: string;
  detail?: string;
  tone?: "orange";
  dismissAfterMs?: number;
};

export type DashboardNotification = { message: string } & Partial<NotificationOptions>;

export function notificationForPublication(
  notification: DashboardNotification | null,
  publicationId: string,
) {
  return notification?.publicationId === undefined || notification.publicationId === publicationId
    ? notification
    : null;
}
