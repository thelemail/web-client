import archive from '$core/assets/mail/archive.svg?no-inline';
import drafts from '$core/assets/mail/drafts.svg?no-inline';
import folder from '$core/assets/mail/folder.svg?no-inline';
import inbox from '$core/assets/mail/inbox.svg?no-inline';
import label from '$core/assets/mail/label.svg?no-inline';
import reader from '$core/assets/mail/reader.svg?no-inline';
import scheduled from '$core/assets/mail/scheduled.svg?no-inline';
import sent from '$core/assets/mail/sent.svg?no-inline';
import snoozed from '$core/assets/mail/snoozed.svg?no-inline';
import spam from '$core/assets/mail/spam.svg?no-inline';
import starred from '$core/assets/mail/starred.svg?no-inline';
import trash from '$core/assets/mail/trash.svg?no-inline';
import search from '$core/assets/reading-glasses.svg?no-inline';
import type { RouteFolder } from './folderRoute';

export const mailIllustrations = {
	inbox, starred, sent, drafts, archive, snoozed, scheduled, spam, trash, folder, label, search, reader
} satisfies Record<RouteFolder | 'folder' | 'label' | 'search' | 'reader', string>;
