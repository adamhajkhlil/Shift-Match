import { requireSupabase } from '../lib/supabase';

export type FeedReactionKind = 'like' | 'love' | 'haha' | 'wow' | 'sad' | 'angry';
export interface FeedPerson { id: string; first_name: string; last_name: string; avatar_url: string | null; }
export interface FeedReaction { id: string; user_id: string; reaction: FeedReactionKind; }
export interface FeedComment {
  id: string; post_id: string; author_id: string; content: string; media_paths: string[]; media_types: string[];
  created_at: string; author: FeedPerson; reactions: FeedReaction[]; media_urls: string[];
}
export interface FeedPost {
  id: string; author_id: string; content: string; media_paths: string[]; media_types: string[];
  created_at: string; author: FeedPerson; reactions: FeedReaction[]; comments: FeedComment[]; media_urls: string[];
}

const personFields = 'id,first_name,last_name,avatar_url';

async function uploadAttachments(userId: string, files: File[]): Promise<{ paths: string[]; types: string[] }> {
  const sb = requireSupabase();
  const paths: string[] = [];
  const types: string[] = [];
  for (const file of files) {
    if (!file.type.startsWith('image/')) throw new Error('Only photos and GIF images are allowed. Videos are not supported.');
    if (file.type === 'image/gif' && file.size > 8 * 1024 * 1024) throw new Error('Each GIF must be 8 MB or smaller.');
    const extension = file.type === 'image/gif' ? 'gif' : file.type === 'image/png' ? 'png' : file.type === 'image/jpeg' ? 'jpg' : 'webp';
    const path = `${userId}/${crypto.randomUUID()}.${extension}`;
    const { error } = await sb.storage.from('employee-feed').upload(path, file, { contentType: file.type, cacheControl: '31536000', upsert: false });
    if (error) {
      if (paths.length) await sb.storage.from('employee-feed').remove(paths);
      throw error;
    }
    paths.push(path);
    types.push(file.type);
  }
  return { paths, types };
}

export async function fetchEmployeeFeed(authorId?: string): Promise<FeedPost[]> {
  const sb = requireSupabase();
  let postQuery = sb.from('employee_feed_posts').select('*').order('created_at', { ascending: false }).limit(60);
  if (authorId) postQuery = postQuery.eq('author_id', authorId);
  const { data: posts, error: postError } = await postQuery;
  if (postError) throw postError;
  const postRows = posts || [];
  if (!postRows.length) return [];
  const postIds = postRows.map((p: any) => p.id);
  const { data: comments, error: commentError } = await sb.from('employee_feed_comments').select('*').in('post_id', postIds).order('created_at', { ascending: true });
  if (commentError) throw commentError;
  const commentRows = comments || [];
  const commentIds = commentRows.map((c: any) => c.id);
  const [postReactionRes, commentReactionRes] = await Promise.all([
    sb.from('employee_feed_post_reactions').select('*').in('post_id', postIds),
    commentIds.length ? sb.from('employee_feed_comment_reactions').select('*').in('comment_id', commentIds) : Promise.resolve({ data: [], error: null }),
  ]);
  if (postReactionRes.error) throw postReactionRes.error;
  if (commentReactionRes.error) throw commentReactionRes.error;
  const peopleIds = [...new Set([
    ...postRows.map((p: any) => p.author_id),
    ...commentRows.map((c: any) => c.author_id),
  ])];
  const { data: people, error: peopleError } = await sb.from('profiles').select(personFields).in('id', peopleIds).eq('status', 'approved');
  if (peopleError) throw peopleError;
  const allMediaPaths = [...postRows, ...commentRows].flatMap((row: any) => row.media_paths || []);
  const signedUrlByPath = new Map<string, string>();
  for (let i = 0; i < allMediaPaths.length; i += 50) {
    const batch = allMediaPaths.slice(i, i + 50);
    const { data: signed, error: signedError } = await sb.storage.from('employee-feed').createSignedUrls(batch, 86400);
    if (signedError) throw signedError;
    for (const item of signed || []) if (item.path && item.signedUrl) signedUrlByPath.set(item.path, item.signedUrl);
  }
  const allMediaPaths = [...postRows, ...commentRows].flatMap((row: any) => row.media_paths || []);
  const signedUrlByPath = new Map<string, string>();
  for (let i = 0; i < allMediaPaths.length; i += 50) {
    const batch = allMediaPaths.slice(i, i + 50);
    const { data: signed, error: signedError } = await sb.storage.from('employee-feed').createSignedUrls(batch, 86400);
    if (signedError) throw signedError;
    for (const item of signed || []) if (item.path && item.signedUrl) signedUrlByPath.set(item.path, item.signedUrl);
  }
  const peopleById = new Map((people || []).map((p: any) => [p.id, p as FeedPerson]));
  const commentReactions = commentReactionRes.data || [];
  const commentsByPost = new Map<string, FeedComment[]>();
  for (const c of commentRows as any[]) {
    const author = peopleById.get(c.author_id);
    if (!author) continue;
    const item: FeedComment = {
      ...c, author,
      media_urls: (c.media_paths || []).map((path: string) => signedUrlByPath.get(path) || ''),
      reactions: commentReactions.filter((r: any) => r.comment_id === c.id) as FeedReaction[],
    };
    commentsByPost.set(c.post_id, [...(commentsByPost.get(c.post_id) || []), item]);
  }
  return (postRows as any[]).flatMap((p) => {
    const author = peopleById.get(p.author_id);
    if (!author) return [];
    return [{
      ...p, author,
      media_urls: (p.media_paths || []).map((path: string) => signedUrlByPath.get(path) || ''),
      reactions: (postReactionRes.data || []).filter((r: any) => r.post_id === p.id) as FeedReaction[],
      comments: commentsByPost.get(p.id) || [],
    } as FeedPost];
  });
}

export async function createFeedPost(userId: string, content: string, files: File[]): Promise<void> {
  const sb = requireSupabase();
  const uploaded = await uploadAttachments(userId, files);
  const { error } = await sb.from('employee_feed_posts').insert({
    author_id: userId, content: content.trim(), media_paths: uploaded.paths, media_types: uploaded.types,
  });
  if (error) {
    if (uploaded.paths.length) await sb.storage.from('employee-feed').remove(uploaded.paths);
    throw error;
  }
}

export async function createFeedComment(userId: string, postId: string, content: string, files: File[]): Promise<void> {
  const sb = requireSupabase();
  const uploaded = await uploadAttachments(userId, files);
  const { error } = await sb.from('employee_feed_comments').insert({
    post_id: postId, author_id: userId, content: content.trim(), media_paths: uploaded.paths, media_types: uploaded.types,
  });
  if (error) {
    if (uploaded.paths.length) await sb.storage.from('employee-feed').remove(uploaded.paths);
    throw error;
  }
}

export async function reactToFeedPost(postId: string, userId: string, reaction: FeedReactionKind): Promise<void> {
  const sb = requireSupabase();
  const { data, error } = await sb.from('employee_feed_post_reactions').select('id,reaction').eq('post_id', postId).eq('user_id', userId).maybeSingle();
  if (error) throw error;
  if (data?.reaction === reaction) {
    const result = await sb.from('employee_feed_post_reactions').delete().eq('id', data.id);
    if (result.error) throw result.error;
  } else {
    const result = await sb.from('employee_feed_post_reactions').upsert({ post_id: postId, user_id: userId, reaction }, { onConflict: 'post_id,user_id' });
    if (result.error) throw result.error;
  }
}

export async function reactToFeedComment(commentId: string, userId: string, reaction: FeedReactionKind): Promise<void> {
  const sb = requireSupabase();
  const { data, error } = await sb.from('employee_feed_comment_reactions').select('id,reaction').eq('comment_id', commentId).eq('user_id', userId).maybeSingle();
  if (error) throw error;
  if (data?.reaction === reaction) {
    const result = await sb.from('employee_feed_comment_reactions').delete().eq('id', data.id);
    if (result.error) throw result.error;
  } else {
    const result = await sb.from('employee_feed_comment_reactions').upsert({ comment_id: commentId, user_id: userId, reaction }, { onConflict: 'comment_id,user_id' });
    if (result.error) throw result.error;
  }
}

export async function deleteFeedComment(comment: FeedComment): Promise<void> {
  const sb = requireSupabase();
  if (comment.media_paths.length) {
    const removed = await sb.storage.from('employee-feed').remove(comment.media_paths);
    if (removed.error) throw removed.error;
  }
  const { error } = await sb.from('employee_feed_comments').delete().eq('id', comment.id);
  if (error) throw error;
}

export async function deleteFeedPost(post: FeedPost): Promise<void> {
  const sb = requireSupabase();
  const paths = [...post.media_paths, ...post.comments.flatMap((c) => c.media_paths)];
  if (paths.length) {
    const removed = await sb.storage.from('employee-feed').remove(paths);
    if (removed.error) throw removed.error;
  }
  const { error } = await sb.from('employee_feed_posts').delete().eq('id', post.id);
  if (error) throw error;
}
