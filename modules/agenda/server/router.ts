import { itemApi } from './itemsApi.ts';
import { linkApi } from './linksApi.ts';
import { meetingApi } from './meetings.ts';
import { runApi } from './runApi.ts';
import { topicApi } from './topicsApi.ts';

export const router = { meeting: meetingApi, topic: topicApi, item: itemApi, run: runApi, link: linkApi };
