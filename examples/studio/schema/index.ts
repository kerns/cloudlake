import {author, category} from './people'
import {lake} from './lake'
import {page} from './page'
import {post} from './post'
import {sections} from './sections'
import {settings} from './settings'

export const schemaTypes = [settings, page, post, lake, author, category, ...sections]
