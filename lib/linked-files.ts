export function workspaceLinkPath(href: string) {
  if (/^https?:\/\//i.test(href) || href.startsWith('#')) return '';
  if (href.startsWith('file://')) {
    try {
      return decodeURIComponent(new URL(href).pathname);
    } catch {
      return '';
    }
  }
  if (/^[a-z][a-z0-9+.-]*:/i.test(href) || href.startsWith('//')) return '';
  try {
    return decodeURIComponent(href.split(/[?#]/, 1)[0]);
  } catch {
    return href.split(/[?#]/, 1)[0];
  }
}

export function resolveDocumentFilePath(path: string, documentPath?: string) {
  if (!path || !documentPath || path.startsWith('/')) return path;
  const parts = documentPath.split('/').slice(0, -1);
  for (const part of path.split('/')) {
    if (part === '.' || part === '') continue;
    if (part === '..') {
      if (parts.length && parts.at(-1) !== '..' && parts.at(-1) !== '')
        parts.pop();
      else if (!documentPath.startsWith('/')) parts.push(part);
    } else parts.push(part);
  }
  return parts.join('/');
}

export function workspaceImageSource(result: {
  content: string;
  encoding?: string;
  content_type?: string;
}) {
  return result.encoding === 'base64' &&
    /^image\/(png|jpeg|gif|webp|svg\+xml)$/.test(result.content_type || '')
    ? `data:${result.content_type};base64,${result.content}`
    : '';
}
