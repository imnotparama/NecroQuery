"""stitch_engine/urls.py"""
from django.urls import path
from . import views

urlpatterns = [
    path('upload/', views.UploadView.as_view(), name='upload'),
    path('sessions/create/', views.SessionCreateView.as_view(), name='session-create'),
    path('sessions/<str:session_id>/schema/', views.SchemaView.as_view(), name='schema'),
    path('sessions/<str:session_id>/poll/', views.PollView.as_view(), name='poll'),
    path('sessions/<str:session_id>/send/', views.SendView.as_view(), name='send'),
    path('mcp/tool-schema', views.MCPToolSchemaView.as_view(), name='mcp-tool-schema'),
    path('mcp/query', views.MCPQueryView.as_view(), name='mcp-query'),
]
