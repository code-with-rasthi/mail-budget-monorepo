// "demo" shows sample segments saved in the browser instead of the API's. Emails can't be sent to those.
export const useSegmentsApi = process.env.NEXT_PUBLIC_SEGMENTS_DATA_SOURCE !== "demo";
