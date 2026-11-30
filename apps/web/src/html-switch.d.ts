// The HTML `switch` attribute on <input type="checkbox"> (Safari 17.4+) is not in @types/react yet.
// Browsers without support ignore it and keep the plain checkbox; role="switch" keeps the a11y semantics.
import 'react'

declare module 'react' {
  interface InputHTMLAttributes<T> {
    switch?: '' | boolean | undefined
  }
}
