import { apiContext, apiError } from "@/server/api";
import { getForumAccess } from "@/server/next";
import { uploadAttachment } from "@/server/services/uploads";

export async function POST(req: Request) {
  try {
    const { ctx, viewer } = await apiContext(req);
    const form = await req.formData();
    const file = form.get("file");
    const forumId = Number(form.get("forumId"));
    if (!(file instanceof File)) return Response.json({ error: "No file uploaded." }, { status: 400 });
    const att = await uploadAttachment(ctx, viewer, await getForumAccess(), file, forumId);
    return Response.json({
      id: att.id,
      filename: att.filename,
      size: att.size,
      url: `/files/${att.r2Key}`,
      isImage: att.mime.startsWith("image/"),
    });
  } catch (e) {
    return apiError(e);
  }
}
