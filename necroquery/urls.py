"""
NecroQuery URL configuration.
"""
from pathlib import Path

from django.conf import settings
from django.http import HttpResponse
from django.urls import path, include
from django.views import View


class IndexView(View):
    """Serve the Vanilla HTML5 frontend shell."""

    def get(self, request):
        index_path = Path(settings.BASE_DIR) / 'frontend' / 'index.html'
        return HttpResponse(index_path.read_text(encoding='utf-8'), content_type='text/html; charset=utf-8')


urlpatterns = [
    path('api/', include('stitch_engine.urls')),
    # Catch-all: serve the frontend SPA for all non-API paths
    path('', IndexView.as_view(), name='index'),
]
