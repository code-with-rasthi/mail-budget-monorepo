// Switch the Segments clients to their HTTP endpoints when those endpoints are ready.
export const useSegmentsApi = process.env.NEXT_PUBLIC_SEGMENTS_DATA_SOURCE === "api";
