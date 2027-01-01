export const FEEDBACK_ENDPOINT = "/api/feedback";

export const FEEDBACK_CATEGORIES = ["bug", "idea", "question"] as const;

export type FeedbackCategory = (typeof FEEDBACK_CATEGORIES)[number];

export const isFeedbackCategory = (
  value: string | undefined
): value is FeedbackCategory =>
  FEEDBACK_CATEGORIES.some((category) => category === value);
