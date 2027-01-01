import type {PluginOptions} from 'sanity'

export interface AiOptions {
  /** The house style, sent with every request: tone, spelling, words to avoid. */
  guide?: string
}

/** Adds an AI menu to the text fields of the Studio. The Cloudlake holds the model and the key: see AI in its dashboard. */
export declare function ai(options?: AiOptions): PluginOptions

declare module 'sanity' {
  interface StringOptions {
    /** `false`: no AI for this field, and its content is not sent along with others. */
    ai?: false
  }
  interface TextOptions {
    /** `false`: no AI for this field, and its content is not sent along with others. */
    ai?: false
  }
  interface ArrayOptions {
    /** `false`: no AI for this field, and its content is not sent along with others. */
    ai?: false
  }
  interface ObjectOptions {
    /** `false`: no AI for anything in this object, and its content is not sent. */
    ai?: false
  }
  interface FileOptions {
    /** `false`: no AI for anything in this image or file, and neither it nor its text is sent. */
    ai?: false
  }
}
